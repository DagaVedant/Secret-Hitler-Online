import {
  nominateChancellor,
  registerVote,
  presidentDiscard,
  chancellorEnact,
  chancellorVeto,
  presidentVeto,
  endTerm,
  endPeek,
  getPeek,
  investigate,
  execute,
  electPresident,
  isFinished,
} from "./rules.ts";
import type { Game, Identity, Player, Policy } from "./rules.ts";

export type Bot = {
  name: string;
  reputation: Record<string, number>;
  known: Record<string, Identity>;
  chancellorChoices: Policy[];
  lastUpdatedRound: number;
};

const MAX_REP = 5;
type Weights = [number, number, number, number];

const seat = (g: Game, name: string) => g.players.find((p) => p.name === name)!;
const isFascistId = (id: Identity | undefined) => id === "FASCIST" || id === "HITLER";
const fascistDanger = (g: Game) => g.liberal >= 4;
const liberalDanger = (g: Game) => g.fascist >= 5;
const canHitlerWin = (g: Game) => g.fascist >= 3;
const others = (g: Game, b: Bot) => g.players.filter((p) => p.alive && p.name !== b.name);

export function newBot(g: Game, name: string): Bot {
  const self = seat(g, name);
  if (!self) throw new Error("bot " + name + " is not in the game");
  self.cpu = true;
  const reputation: Record<string, number> = {};
  for (const p of g.players) reputation[p.name] = 0;
  const known: Record<string, Identity> = {};
  const myId = self.id;
  if (myId === "FASCIST" || (myId === "HITLER" && g.players.length <= 6)) {
    for (const p of g.players) if (p.name !== name) known[p.name] = p.id;
  }
  known[name] = myId;
  return { name, reputation, known, chancellorChoices: [], lastUpdatedRound: 1 };
}

function rep(b: Bot, name: string, mod: number) {
  const n = (b.reputation[name] ?? 0) + mod;
  b.reputation[name] = Math.min(MAX_REP, Math.max(-MAX_REP, n));
}

function repWithIdentity(b: Bot, name: string): number {
  const known = b.known[name];
  if (known) return known === "FASCIST" || known === "HITLER" ? -MAX_REP : MAX_REP;
  return b.reputation[name] ?? 0;
}

function weightOf(b: Bot, p: Player, [fw, hw, lw, ub]: Weights): number {
  let w: number;
  const known = b.known[p.name];
  if (known) {
    w = known === "FASCIST" ? fw : known === "HITLER" ? hw : lw;
  } else {
    const t = ((b.reputation[p.name] ?? 0) + MAX_REP) / (2 * MAX_REP);
    w = t * lw + (1 - t) * fw;
  }
  if (!p.cpu) w += ub;
  return Math.max(w, 0);
}

// Picks one candidate with probability proportional to its weight.
function pick(b: Bot, cands: Player[], w: Weights): string | undefined {
  if (cands.length === 0) return undefined;
  const ws = cands.map((p) => weightOf(b, p, w));
  const total = ws.reduce((a, x) => a + x, 0);
  if (total === 0) return cands[Math.floor(Math.random() * cands.length)].name;
  let r = Math.random() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= ws[i];
    if (r < 0) return cands[i].name;
  }
  return cands[cands.length - 1].name;
}

function update(g: Game, b: Bot) {
  if (!(g.round > b.lastUpdatedRound && g.state === "POST_LEGISLATIVE")) return;
  const last = g.lastPolicy;
  if (!last || g.trackerAdvanced) return;
  const pres = g.president;
  const chan = g.chancellor;
  if (b.name === pres) {
    // We tested the chancellor. Did they pass?
    if (b.chancellorChoices[0] !== b.chancellorChoices[1]) {
      rep(b, chan, last === "FASCIST" ? -3 : 3);
    }
  } else if (b.name === chan) {
    // Nothing to learn about ourselves.
  } else {
    if (!pres || !chan) return;
    const mod = last === "LIBERAL" ? 1 : -1;
    rep(b, pres, mod);
    rep(b, chan, mod);
  }
  b.lastUpdatedRound = g.round;
}

function nominate(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  const living = g.players.filter((p) => p.alive).length;
  const cands = others(g, b).filter(
    (p) => p.name !== g.lastChancellor && !(living > 5 && p.name === g.lastPresident),
  );
  const id = b.known[b.name];
  let name: string | undefined;
  if (id === "FASCIST") {
    name = pick(b, cands, canHitlerWin(g) ? [0.35, 1.5, 0.15, 0.05] : [1, 0.25, 0.5, 0.25]);
  } else if (id === "HITLER") {
    name = pick(b, cands, [0.5, 0, 1, 0.25]);
  } else {
    name = pick(b, cands, [0.01, 0, 1, canHitlerWin(g) ? 0.05 : 0.1]);
  }
  if (!name) return false;
  nominateChancellor(g, name);
  return true;
}

function castVote(g: Game, b: Bot, p: number): boolean {
  registerVote(g, b.name, Math.random() <= p);
  return true;
}

function vote(g: Game, b: Bot): boolean {
  if (g.votes[b.name] !== undefined) return false;
  const myId = b.known[b.name];
  const pres = g.president;
  const chan = g.chancellor;
  let pr = repWithIdentity(b, pres);
  let cr = repWithIdentity(b, chan);
  // Hitler treats itself as liberal when it is part of the legislature.
  if (myId === "HITLER") {
    if (b.name === pres) pr = MAX_REP;
    else if (b.name === chan) cr = MAX_REP;
  }
  const combined = pr + cr;
  const t = (combined + 2 * MAX_REP) / (4 * MAX_REP);

  if (isFascistId(myId) && canHitlerWin(g) && b.known[chan] === "HITLER") {
    return castVote(g, b, 0.99);
  }
  if (myId === "FASCIST" || (myId === "HITLER" && fascistDanger(g))) {
    const danger = fascistDanger(g);
    const fv = danger ? 0.9 : 0.8;
    const lv = danger ? 0.25 : 0.6;
    return castVote(g, b, t * lv + (1 - t) * fv);
  }
  const minInd = canHitlerWin(g) ? -2 : -3;
  const minComb = canHitlerWin(g) ? -1 : -2;
  if (pr < minInd || cr < minInd || combined < minComb) return castVote(g, b, 0.05);
  return castVote(g, b, 2 * t - t * t);
}

function discard(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  const hand = g.hand;
  const n = hand.length;
  const f = hand.filter((p) => p === "FASCIST").length;
  const id = b.known[b.name];
  const randomIdx = Math.floor(Math.random() * n);
  let idx: number;
  if (f === 0 || f === n) idx = 0;
  else if (id === "FASCIST") idx = hand.indexOf("LIBERAL");
  else if (id === "HITLER") idx = fascistDanger(g) ? hand.indexOf("LIBERAL") : randomIdx;
  else idx = f === 2 || liberalDanger(g) ? hand.indexOf("FASCIST") : randomIdx;
  b.chancellorChoices = hand.filter((_, i) => i !== idx);
  presidentDiscard(g, idx);
  return true;
}

function enact(g: Game, b: Bot): boolean {
  if (g.chancellor !== b.name) return false;
  const hand = g.hand;
  const id = b.known[b.name];
  const canVeto = g.fascist === 5 && !g.vetoOccurred;
  if (hand[0] === hand[1]) {
    const t = hand[0];
    if (canVeto && t === "FASCIST" && id === "LIBERAL") {
      chancellorVeto(g);
      return true;
    }
    if (canVeto && t === "LIBERAL" && isFascistId(id)) {
      const pid = b.known[g.president];
      if (pid === "HITLER" || pid === "FASCIST") {
        chancellorVeto(g);
        return true;
      }
    }
    chancellorEnact(g, 0);
    return true;
  }
  const useFascist = id === "FASCIST" || (id === "HITLER" && fascistDanger(g));
  chancellorEnact(g, hand.indexOf(useFascist ? "FASCIST" : "LIBERAL"));
  return true;
}

function presidentVetoStep(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  const hand = g.hand;
  if (hand[0] === hand[1]) {
    const t = hand[0];
    if (b.known[b.name] === "LIBERAL") {
      const allow = t === "FASCIST";
      presidentVeto(g, allow);
      rep(b, g.chancellor, allow ? 4 : -4);
    } else {
      presidentVeto(g, t === "LIBERAL");
    }
  } else {
    presidentVeto(g, false);
    rep(b, g.chancellor, -1);
  }
  return true;
}

function peek(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  getPeek(g);
  endPeek(g);
  return true;
}

function investigateStep(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  const cands = others(g, b).filter((p) => !p.investigated);
  const name =
    b.known[b.name] === "LIBERAL"
      ? pick(b, cands, [1, 0, -0.4, 0.5])
      : pick(b, cands, [1, 1, 1, 0.5]);
  if (!name) return false;
  b.known[name] = investigate(g, name);
  return true;
}

function electStep(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  const cands = others(g, b);
  const name =
    b.known[b.name] === "LIBERAL"
      ? pick(b, cands, [-0.8, 0, 1, 0.5])
      : pick(b, cands, [1, 1, 0.5, 0.5]);
  if (!name) return false;
  electPresident(g, name);
  return true;
}

function executeStep(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  let cands = others(g, b);
  let name: string | undefined;
  if (b.known[b.name] === "LIBERAL") {
    name = pick(b, cands, [1, 1, -0.4, 0]);
  } else {
    cands = cands.filter((p) => b.known[p.name] !== "HITLER");
    name = pick(b, cands, [0.5, 0, 1, 0]);
  }
  if (!name) return false;
  execute(g, name);
  return true;
}

function endTermStep(g: Game, b: Bot): boolean {
  if (g.president !== b.name) return false;
  endTerm(g);
  return true;
}

function act(g: Game, b: Bot): boolean {
  if (!seat(g, b.name).alive) return false;
  switch (g.state) {
    case "CHANCELLOR_NOMINATION":
      return nominate(g, b);
    case "CHANCELLOR_VOTING":
      return vote(g, b);
    case "LEGISLATIVE_PRESIDENT":
      return discard(g, b);
    case "LEGISLATIVE_CHANCELLOR":
      return enact(g, b);
    case "LEGISLATIVE_PRESIDENT_VETO":
      return presidentVetoStep(g, b);
    case "PRESIDENTIAL_POWER_PEEK":
      return peek(g, b);
    case "PRESIDENTIAL_POWER_INVESTIGATE":
      return investigateStep(g, b);
    case "PRESIDENTIAL_POWER_EXECUTION":
      return executeStep(g, b);
    case "PRESIDENTIAL_POWER_ELECTION":
      return electStep(g, b);
    case "POST_LEGISLATIVE":
      return endTermStep(g, b);
    default:
      return false;
  }
}

// Same as Lobby.updateAllUsers for CPU players: update all bots, then let them act.
export function botStep(g: Game, bots: Bot[]): boolean {
  if (isFinished(g)) return false;
  for (const b of bots) update(g, b);
  if (g.state === "CHANCELLOR_VOTING") {
    let acted = false;
    for (const b of bots) {
      if (act(g, b)) {
        acted = true;
        if (g.state !== "CHANCELLOR_VOTING") break;
      }
    }
    return acted;
  }
  for (const b of bots) if (act(g, b)) return true;
  return false;
}
