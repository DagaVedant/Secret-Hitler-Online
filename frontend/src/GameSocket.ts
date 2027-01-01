// Talks to the game's edge function but looks like a WebSocket to App.tsx.
// iPhone suspends background tabs and kills their sockets, so there is no connection to lose:
// we poll while the tab is visible and fetch the latest state as soon as it comes back.

const GAME_URL = process.env.REACT_APP_GAME_URL || "http://localhost:8788";
const POLL_MS = 2000; // shortcut: plain polling, switch to Supabase Realtime if the free invocation quota runs out
const MAX_RETRY_MS = 8000;
const TIMEOUT_MS = 8000;
const SLOW_MS = 1500; // a request slower than this after coming back is worth telling the player about
const SESSION_KEY = "sh-session";

function deviceToken(): string {
  let token = localStorage.getItem("sh-token");
  if (!token) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("sh-token", token);
  }
  return token;
}

function post(
  body: object,
  signal?: AbortSignal,
  keepalive?: boolean
): Promise<Response> {
  return fetch(GAME_URL, {
    keepalive,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export const createLobby = () => post({ op: "new" });

export const checkLogin = (name: string, lobby: string) =>
  post({ op: "login", name, lobby, token: deviceToken() });

/** The seat to return to if the browser reloads a discarded tab. */
export function savedSession(): { name: string; lobby: string } | null {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

export const forgetSession = () => localStorage.removeItem(SESSION_KEY);

// Fetched ahead of the tap: iOS wants the subscribe call close to it.
let vapidKey: Promise<string> | undefined;

function loadVapidKey(): Promise<string> {
  vapidKey = vapidKey || post({ op: "vapid" })
    .then((res) => (res.ok ? res.text() : ""))
    .catch(() => "")
    .then((key) => {
      if (!key) vapidKey = undefined; // ask again next time
      return key;
    });
  return vapidKey;
}

export const canNotify = () =>
  "Notification" in window &&
  "serviceWorker" in navigator &&
  "PushManager" in window;

/** Set while the server cannot be reached. */
export type ConnectionStatus = {
  trying: boolean; // a request is in flight right now
  pending: boolean; // the player has a choice waiting to be sent
  offline: boolean;
};

export class GameSocket {
  readonly OPEN = 1;
  onmessage: ((msg: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onstatus: ((status: ConnectionStatus | null) => void) | null = null;
  /** Why the server turned us away, if it did. */
  refusal = "";

  private since = 0;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private polling?: AbortController;
  private commands: object[] = [];
  private busy = false;
  private failures = 0;
  private resumed = true; // first request, or first since the tab came back

  constructor(
    private name: string,
    private lobby: string
  ) {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ name, lobby }));
    document.addEventListener("visibilitychange", this.wake);
    window.addEventListener("pageshow", this.wake);
    window.addEventListener("online", this.wake);
    document.addEventListener("visibilitychange", this.away);
    this.timer = setTimeout(this.run, 0);
    void this.subscribe(false);
  }

  get url() {
    return GAME_URL + " " + this.lobby;
  }

  send(json: string) {
    const { command, name, lobby, ...params } = JSON.parse(json);
    if (command === "ping") return;
    const next = { command, ...params };
    // A button tapped again while offline must not be sent twice.
    if (!this.commands.some((c) => JSON.stringify(c) === JSON.stringify(next))) {
      this.commands.push(next);
    }
    if (this.failures) this.report(true);
    this.wake();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    if (this.commands.length) void this.run(); // a "leave" queued just before closing
    document.removeEventListener("visibilitychange", this.wake);
    document.removeEventListener("visibilitychange", this.away);
    window.removeEventListener("pageshow", this.wake);
    window.removeEventListener("online", this.wake);
    setTimeout(() => this.onclose?.(), 0); // async, like a real WebSocket
  }

  /** Try again now instead of waiting out the backoff. */
  retry() {
    this.failures = Math.min(this.failures, 1);
    this.report(true);
    this.wake();
  }

  /** Registers this device for "your turn" notifications. Asks first only if told to. */
  async subscribe(ask: boolean) {
    if (!canNotify()) return;
    const key = loadVapidKey();
    // iOS only shows the permission prompt straight from a tap, so ask before any other await.
    if (ask) await Notification.requestPermission();
    const applicationServerKey = await key;
    if (Notification.permission !== "granted" || !applicationServerKey) return;
    const { pushManager } = await navigator.serviceWorker.ready;
    const subscription =
      (await pushManager.getSubscription()) ??
      (await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      }));
    this.commands.push({
      command: "subscribe",
      subscription: subscription.toJSON(),
    });
    this.wake();
  }

  // Tell the server we stopped watching; keepalive lets the request outlive the frozen page.
  private away = () => {
    if (this.closed || document.visibilityState !== "hidden") return;
    clearTimeout(this.timer);
    this.polling?.abort("wake");
    post(
      {
        op: "sync",
        command: "away",
        name: this.name,
        lobby: this.lobby,
        token: deviceToken(),
        since: this.since,
      },
      undefined,
      true
    ).catch(() => {});
  };

  private report(trying: boolean) {
    if (this.closed) return;
    this.onstatus?.({
      trying,
      pending: this.commands.length > 0,
      offline: navigator.onLine === false,
    });
  }

  private wake = (event?: Event) => {
    if (this.closed || document.visibilityState === "hidden") return;
    if (event) this.resumed = true;
    this.polling?.abort("wake"); // a request frozen with the tab may never finish
    clearTimeout(this.timer);
    this.timer = setTimeout(this.run, 0);
  };

  // One request at a time: queued commands first, otherwise a poll.
  private run = async () => {
    const hidden = document.visibilityState === "hidden";
    // A poll from a hidden tab would mark the player as watching again.
    if (this.busy || (hidden && !this.commands.length)) return;
    this.busy = true;
    let delay = POLL_MS;
    const command = this.commands[0];
    const abort = new AbortController();
    if (!command) this.polling = abort; // never abort a command midway
    const timeout = setTimeout(() => abort.abort(), TIMEOUT_MS);
    const slow = this.resumed
      ? setTimeout(() => this.report(true), SLOW_MS)
      : undefined;
    try {
      if (this.failures) this.report(true);
      const res = await post(
        {
          ...command,
          op: "sync",
          name: this.name,
          lobby: this.lobby,
          token: deviceToken(),
          since: this.since,
        },
        abort.signal
      );
      if (res.status >= 500) throw new Error("Server error " + res.status);
      this.failures = 0;
      this.resumed = false;
      this.onstatus?.(null);
      if (res.ok) {
        const { rev, packets } = await res.json();
        if (command) this.commands.shift();
        this.since = rev;
        for (const packet of packets) {
          // "leave" is sent just before close(), so its reply is expected to be ignored.
          if (this.closed) break;
          this.onmessage?.({ data: JSON.stringify(packet) } as MessageEvent);
        }
      } else {
        this.refusal = await res.text();
        if (!this.closed) forgetSession(); // lobby gone, or the seat is not ours
        this.commands = [];
        this.close();
      }
    } catch {
      if (abort.signal.reason === "wake") {
        delay = 0;
      } else {
        // Keep the command and back off: 1s, 2s, 4s, then every 8s.
        this.failures++;
        delay = Math.min(1000 * 2 ** (this.failures - 1), MAX_RETRY_MS);
        this.report(false);
      }
    } finally {
      clearTimeout(timeout);
      if (slow) clearTimeout(slow);
      this.polling = undefined;
      this.busy = false;
    }
    if (this.commands.length && !command && !this.failures) delay = 0;
    const visible = document.visibilityState !== "hidden";
    if (this.commands.length || (!this.closed && visible)) {
      clearTimeout(this.timer);
      this.timer = setTimeout(this.run, delay);
    }
  };
}
