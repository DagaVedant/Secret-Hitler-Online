// Stateless port of server/SecretHitlerServer.java + server/util/Lobby.java. Runs on Deno and Node.
import * as rules from "./rules.ts";
import type { Game } from "./rules.ts";
import { newBot, botStep } from "./bots.ts";
import type { Bot } from "./bots.ts";
import { pushTarget, notices } from "./notify.ts";
import type { Push, Subscription } from "./notify.ts";

type User = {
  name: string;
  token: string;
  icon: string;
  seen: number;
  present: boolean;
  away?: boolean; // the app is in the background, so notifications are wanted
  push?: Subscription;
};
export type Lobby = {
  rev: number; // bumps on every change players can see
  users: User[];
  game: Game | null;
  bots: Bot[];
  botAt: number;
  startRev: number;
  over: { game: Game; from: number; to: number } | null;
};
export type Store = {
  get(code: string): Promise<{ lobby: Lobby; version: number } | null>;
  insert(code: string, lobby: Lobby): Promise<boolean>; // false if the code is taken
  update(code: string, lobby: Lobby, version: number): Promise<boolean>; // false if version moved
};

const DEFAULT_ICON = "p_default";
const CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTWXYZ";
const AWAY_MS = 10 * 60 * 1000; // lobby only: after this a player stops being listed
const SEEN_MS = 60 * 1000;
const BOT_DELAY_MS = 4000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: string) => new Response(body, { status, headers: CORS });

class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const present = (l: Lobby) => l.users.filter((u) => u.present);

// Throws if this name + token may not be in the lobby; otherwise returns the matching user, if any.
function admit(l: Lobby, name: string, token: string, now: number): User | undefined {
  const user = l.users.find((u) => u.name === name);
  if (l.game) {
    // Mid-game only the original device gets its seat back: anyone else would see its role.
    if (user?.token === token && l.game.players.some((p) => p.name === name)) return user;
    throw new Refused(488, "The lobby is currently in a game.");
  }
  const away = !user || !user.present || now - user.seen > AWAY_MS;
  if (user && user.token !== token && !away) throw new Refused(403, "That name is already in the lobby.");
  if ((!user || !user.present) && present(l).length >= 10) throw new Refused(489, "The lobby is currently full.");
  return user;
}

function startGame(l: Lobby) {
  if (l.game) throw new Error("A game is already in progress.");
  const humans = present(l);
  if (humans.length > 10) throw new Error("Too many players.");
  if (humans.some((u) => u.icon === DEFAULT_ICON)) throw new Error("Not all players have selected icons.");
  l.users = humans;
  const botNames: string[] = [];
  for (let i = 1; humans.length + botNames.length < 5; i++) {
    if (!humans.some((u) => u.name === "Bot " + i)) botNames.push("Bot " + i);
  }
  const names = [...humans.map((u) => u.name), ...botNames];
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  l.game = rules.newGame(names);
  l.bots = botNames.map((n) => newBot(l.game!, n));
  l.over = null;
  l.startRev = l.rev + 1;
}

// Applies one player command; returns any packet meant only for that player.
function command(l: Lobby, user: User, body: any): object | null {
  const name = user.name;
  const president = () => {
    if (!l.game || l.game.president !== name) throw new Error(name + " is not the president.");
    return l.game;
  };
  const chancellor = () => {
    if (!l.game || l.game.chancellor !== name) throw new Error(name + " is not the chancellor.");
    return l.game;
  };
  switch (body.command) {
    case "start-game": startGame(l); break;
    case "get-state": break;
    case "away": break; // recorded by sync()
    case "subscribe":
      user.push = pushTarget(body.subscription);
      break;
    case "select-icon": {
      const icon = String(body.icon).slice(0, 40);
      if (icon === DEFAULT_ICON || !present(l).some((u) => u.icon === icon)) user.icon = icon;
      break;
    }
    case "leave":
      l.users = l.users.filter((u) => u !== user);
      if (!l.game) break;
      // A bot takes the empty seat; with no people left there is nobody to play for.
      if (l.users.some((u) => l.game!.players.some((p) => p.name === u.name))) {
        l.bots.push(newBot(l.game, name));
      } else {
        l.game = null;
        l.bots = [];
      }
      break;
    case "nominate-chancellor": rules.nominateChancellor(president(), body.target); break;
    case "register-vote":
      if (!l.game) throw new Error("No game.");
      rules.registerVote(l.game, name, body.vote);
      break;
    case "register-president-choice": rules.presidentDiscard(president(), body.choice); break;
    case "register-chancellor-choice": rules.chancellorEnact(chancellor(), body.choice); break;
    case "chancellor-veto": rules.chancellorVeto(chancellor()); break;
    case "president-veto": rules.presidentVeto(president(), body.veto); break;
    case "register-execution": rules.execute(president(), body.target); break;
    case "register-special-election": rules.electPresident(president(), body.target); break;
    case "get-investigation":
      return { type: "investigation", investigation: rules.investigate(president(), body.target), target: body.target };
    case "register-peek": rules.endPeek(president()); break;
    case "end-term": rules.endTerm(president()); break;
    default: throw new Error("Unrecognized command.");
  }
  return null;
}

function finishGame(l: Lobby) {
  if (!l.game || !rules.isFinished(l.game)) return;
  l.over = { game: l.game, from: l.startRev, to: l.rev };
  l.game = null;
  l.bots = [];
  const now = Date.now();
  for (const u of l.users) u.seen = now; // a long game must not mark everyone away
}

function statePacket(l: Lobby, name: string, since: number) {
  // A player who was watching a game that has since ended still gets its final state once.
  const ended = l.over && since >= l.over.from && since < l.over.to ? l.over.game : null;
  const game = ended ?? l.game;
  const icon = Object.fromEntries(present(l).map((u) => [u.name, u.icon]));
  if (game) return { ...rules.view(game, name), type: "game", icon };
  return { type: "lobby", usernames: present(l).map((u) => u.name), icon };
}

// One request from a player: join or refresh the seat, run a command, let a bot move, report state.
async function sync(store: Store, body: any, name: string, token: string, push?: Push) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const row = await store.get(body.lobby);
    if (!row) throw new Refused(404, "No such lobby found.");
    const l = row.lobby;
    const now = Date.now();
    const before = l.game && structuredClone(l.game);
    let dirty = false;
    let changed = false;

    let user = admit(l, name, token, now);
    if (!user) {
      user = { name, token, icon: DEFAULT_ICON, seen: now, present: false };
      l.users.push(user);
    }
    if (!user.present) {
      if (present(l).some((u) => u.icon === user!.icon)) user.icon = DEFAULT_ICON;
      user.present = true;
      changed = true;
    }
    if (user.token !== token || now - user.seen > SEEN_MS) {
      user.token = token;
      user.seen = now;
      dirty = true;
    }
    if (!l.game) {
      for (const u of l.users) {
        if (u.present && now - u.seen > AWAY_MS) {
          u.present = false;
          changed = true;
        }
      }
    }

    if (!user.away !== !(body.command === "away")) {
      user.away = body.command === "away";
      dirty = true;
    }

    const packets: object[] = [];
    let failed = false;
    if (body.command) {
      const backup = JSON.stringify(l);
      try {
        const own = command(l, user, body);
        if (body.command === "subscribe") dirty = true;
        else if (body.command !== "get-state" && body.command !== "away") changed = true;
        // "ok" releases a waiting button in the app, so background commands must not send it.
        if (body.command !== "subscribe" && body.command !== "away") packets.push({ type: "ok" });
        if (own) packets.push(own);
      } catch (e) {
        // Refused by the rules (usually a double tap): undo and resend the state.
        console.log(body.command + " refused: " + (e as Error).message);
        Object.assign(l, JSON.parse(backup));
        failed = true;
      }
    } else if (l.game && l.bots.length && now - l.botAt >= BOT_DELAY_MS) {
      const before = JSON.stringify(l.bots);
      if (botStep(l.game, l.bots)) changed = true;
      else if (JSON.stringify(l.bots) !== before) dirty = true;
    }

    if (changed) {
      l.rev++;
      l.botAt = now;
    }
    finishGame(l);
    if ((dirty || changed) && !(await store.update(body.lobby, l, row.version))) {
      await new Promise((r) => setTimeout(r, Math.random() * 50 * (attempt + 1)));
      continue;
    }

    if (changed && push) {
      // l.game is cleared when a game ends, so look at the finished copy then.
      const after = l.game ?? (before ? l.over?.game : null);
      await Promise.allSettled(
        notices(before, after ?? null).flatMap(({ name, message }) => {
          const to = l.users.find((u) => u.name === name);
          return to?.away && to.push ? [push(to.push, message)] : [];
        }),
      );
    }

    const since = Number(body.since) || 0;
    if (since !== l.rev || failed || body.command === "get-state") packets.push(statePacket(l, name, since));
    return { rev: l.rev, packets };
  }
  throw new Refused(503, "The lobby is busy. Try again.");
}

async function createLobby(store: Store): Promise<string> {
  for (;;) {
    let code = "";
    while (code.length < 4) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    const empty: Lobby = { rev: 1, users: [], game: null, bots: [], botAt: 0, startRev: 0, over: null };
    if (await store.insert(code, empty)) return code;
  }
}

export type Notifier = { publicKey: string; push: Push };

export async function handle(store: Store, req: Request, notifier?: Notifier): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, "Use POST.");
  try {
    const body = await req.json().catch(() => null);
    if (body?.op === "new") return reply(200, await createLobby(store));
    if (body?.op === "vapid") return reply(200, notifier?.publicKey ?? "");

    const name = typeof body?.name === "string" ? body.name : "";
    const token = typeof body?.token === "string" ? body.token : "";
    if (!name.trim() || name.length > 20 || name === "__proto__" || !/^[A-Z]{4}$/.test(body?.lobby) ||
        !/^[0-9a-f]{32}$/.test(token)) {
      return reply(400, "Lobby and name must be specified.");
    }
    if (body.op === "login") {
      const row = await store.get(body.lobby);
      if (!row) return reply(404, "No such lobby found.");
      admit(row.lobby, name, token, Date.now());
      return reply(200, "Login request valid.");
    }
    if (body.op === "sync") return reply(200, JSON.stringify(await sync(store, body, name, token, notifier?.push)));
    return reply(400, "Unknown request.");
  } catch (e) {
    if (e instanceof Refused) return reply(e.status, e.message);
    console.error(e);
    return reply(500, "Server error.");
  }
}
