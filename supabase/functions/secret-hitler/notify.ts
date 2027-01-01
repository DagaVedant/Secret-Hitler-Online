// Who to notify when the game changes. Messages are generic so a lock screen never shows a role.
import * as rules from "./rules.ts";
import type { Game } from "./rules.ts";

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
export type Push = (to: Subscription, message: { title: string; body: string }) => Promise<void>;

// The server POSTs to this URL, so only the browsers' own push services are allowed.
const PUSH_HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

export function pushTarget(value: any): Subscription {
  const url = new URL(String(value?.endpoint));
  const p256dh = value?.keys?.p256dh;
  const auth = value?.keys?.auth;
  if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname) || url.href.length > 600 ||
      typeof p256dh !== "string" || p256dh.length > 120 || typeof auth !== "string" || auth.length > 40) {
    throw new Error("Not a push subscription.");
  }
  return { endpoint: url.href, keys: { p256dh, auth } };
}

// Players the game is waiting on.
function waitingOn(g: Game): string[] {
  if (rules.isFinished(g)) return [];
  if (g.state === "CHANCELLOR_VOTING") {
    return g.players.filter((p) => p.alive && !(p.name in g.votes)).map((p) => p.name);
  }
  return [g.state === "LEGISLATIVE_CHANCELLOR" ? g.chancellor! : g.president];
}

function news(before: Game, after: Game): string | null {
  if (rules.isFinished(after)) return "The game is over.";
  if (after.fascist + after.liberal > before.fascist + before.liberal) return "A policy was enacted.";
  if (after.players.some((p, i) => !p.alive && before.players[i].alive)) return "A player was executed.";
  return null;
}

export function notices(before: Game | null, after: Game | null) {
  if (!after) return [];
  const same = before && before.round === after.round && before.state === after.state;
  const alreadyWaiting = same ? waitingOn(before) : [];
  const waiting = waitingOn(after);
  const update = before ? news(before, after) : "The game has started.";
  return after.players.flatMap((p) => {
    const mine = waiting.includes(p.name) && !alreadyWaiting.includes(p.name);
    const body = mine
      ? after.state === "CHANCELLOR_VOTING" ? "Time to vote." : "It's your turn."
      : update;
    return body ? [{ name: p.name, message: { title: "Secret Hitler", body } }] : [];
  });
}
