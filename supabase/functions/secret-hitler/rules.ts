// Secret Hitler rules, ported from backend/src/main/java/game/SecretHitlerGame.java.
// State is plain JSON. Action functions mutate the Game in place and throw Error on invalid input.

export type Policy = "FASCIST" | "LIBERAL";
export type Identity = "FASCIST" | "LIBERAL" | "HITLER";
export type Player = { name: string; id: Identity; alive: boolean; investigated: boolean; cpu: boolean };
export type Game = {
  players: Player[];
  fascist: number;
  liberal: number;
  draw: Policy[];
  discard: Policy[];
  hand: Policy[];
  electionTracker: number;
  trackerAdvanced: boolean;
  vetoOccurred: boolean;
  state: string;
  lastState: string;
  round: number;
  president: string;
  chancellor: string | null;
  lastPresident: string | null;
  lastChancellor: string | null;
  nextPresident: string | null;
  electedPresident: string | null;
  target: string | null;
  lastPolicy: Policy;
  votes: Record<string, boolean>;
};

// Fascist seats by player count (5..10).
const FASCISTS: Record<number, number> = { 5: 1, 6: 1, 7: 2, 8: 2, 9: 3, 10: 3 };
const FINISHED = ["FASCIST_VICTORY_ELECTION", "FASCIST_VICTORY_POLICY", "LIBERAL_VICTORY_EXECUTION", "LIBERAL_VICTORY_POLICY"];

function fail(message: string): never {
  throw new Error(message);
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function assertState(g: Game, state: string): void {
  if (g.state !== state) fail("Invalid state " + g.state + ", expected " + state + ".");
}

function assertIndex(index: number, max: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= max) fail("Invalid index " + index + ".");
}

function assertBool(value: boolean): void {
  if (typeof value !== "boolean") fail("Expected a boolean.");
}

function player(g: Game, name: string): Player {
  const p = g.players.find((x) => x.name === name);
  if (!p) fail("Player " + name + " does not exist.");
  return p;
}

function living(g: Game): number {
  return g.players.filter((p) => p.alive).length;
}

// Next living player after `name` in seat order, or null if none.
function nextAlive(g: Game, name: string): string | null {
  const n = g.players.length;
  const start = g.players.findIndex((p) => p.name === name);
  for (let i = 1; i < n; i++) {
    const p = g.players[(start + i) % n];
    if (p.alive) return p.name;
  }
  return null;
}

function concludePresidential(g: Game): void {
  g.lastState = g.state;
  g.state = "POST_LEGISLATIVE";
}

// Refill the draw pile from discard when fewer than 3 cards remain.
function refill(g: Game): void {
  if (g.draw.length < 3) {
    g.draw = shuffle(g.draw.concat(g.discard));
    g.discard = [];
  }
}

function enact(g: Game, policy: Policy): void {
  if (policy === "FASCIST") g.fascist++;
  else g.liberal++;
}

// Presidential power (if any) unlocked by enacting a fascist policy; returns the next state.
function powerState(g: Game, policy: Policy): string {
  const n = g.players.length;
  const f = g.fascist;
  if (policy !== "FASCIST") return "POST_LEGISLATIVE";
  if (f === 4 || f === 5) return "PRESIDENTIAL_POWER_EXECUTION";
  if (n <= 6) return f === 3 ? "PRESIDENTIAL_POWER_PEEK" : "POST_LEGISLATIVE";
  if (f === 3) return "PRESIDENTIAL_POWER_ELECTION";
  if (f === 2 || (f === 1 && n >= 9)) return "PRESIDENTIAL_POWER_INVESTIGATE";
  return "POST_LEGISLATIVE";
}

function checkVictory(g: Game): void {
  const end = g.fascist >= 6 ? "FASCIST_VICTORY_POLICY" : g.liberal >= 5 ? "LIBERAL_VICTORY_POLICY" : null;
  if (end) {
    g.lastState = g.state;
    g.state = end;
  }
}

// Called after a policy is enacted (counts already updated).
function onEnact(g: Game, policy: Policy): void {
  g.electionTracker = 0;
  g.lastPolicy = policy;
  refill(g);
  if (g.trackerAdvanced) {
    g.state = "POST_LEGISLATIVE";
    g.lastChancellor = null;
    g.lastPresident = null;
  } else {
    g.lastState = g.state;
    g.state = powerState(g, policy);
  }
  checkVictory(g);
}

function advanceTracker(g: Game): void {
  g.trackerAdvanced = true;
  g.electionTracker++;
  if (g.electionTracker === 3) {
    refill(g);
    const policy = g.draw.shift() as Policy;
    enact(g, policy);
    g.electionTracker = 0;
    onEnact(g, policy);
  } else {
    concludePresidential(g);
  }
}

export function newGame(names: string[]): Game {
  const n = names.length;
  if (n < 5 || n > 10) fail("Need 5 to 10 players, got " + n + ".");
  if (new Set(names).size !== n) fail("Player names must be unique.");
  const fascists = FASCISTS[n];
  const ids: Identity[] = [];
  for (let i = 0; i < n; i++) ids.push(i === 0 ? "HITLER" : i <= fascists ? "FASCIST" : "LIBERAL");
  shuffle(ids);
  const deck: Policy[] = [];
  for (let i = 0; i < 17; i++) deck.push(i < 11 ? "FASCIST" : "LIBERAL");
  return {
    players: names.map((name, i) => ({ name, id: ids[i], alive: true, investigated: false, cpu: false })),
    fascist: 0,
    liberal: 0,
    draw: shuffle(deck),
    discard: [],
    hand: [],
    electionTracker: 0,
    trackerAdvanced: false,
    vetoOccurred: false,
    state: "CHANCELLOR_NOMINATION",
    lastState: "SETUP",
    round: 1,
    president: names[0],
    chancellor: null,
    lastPresident: null,
    lastChancellor: null,
    nextPresident: null,
    electedPresident: null,
    target: null,
    lastPolicy: "FASCIST",
    votes: {},
  };
}

export function nominateChancellor(g: Game, name: string): void {
  assertState(g, "CHANCELLOR_NOMINATION");
  if (name === g.lastChancellor || (name === g.lastPresident && living(g) > 5)) {
    fail("Cannot elect chancellor that was previously in office.");
  }
  const p = player(g, name);
  if (!p.alive) fail("Player " + name + " is dead and cannot be elected for chancellor.");
  if (name === g.president) fail("President cannot choose themselves as chancellor.");
  g.trackerAdvanced = false;
  g.chancellor = name;
  g.lastState = g.state;
  g.state = "CHANCELLOR_VOTING";
  g.votes = {};
}

export function registerVote(g: Game, name: string, vote: boolean): void {
  assertBool(vote);
  const p = player(g, name);
  if (Object.hasOwn(g.votes, name)) fail("Player " + name + " cannot vote twice.");
  if (!p.alive) fail("Player " + name + " is dead and cannot vote.");
  assertState(g, "CHANCELLOR_VOTING");
  g.votes[name] = vote;
  const voters = g.players.filter((x) => x.alive);
  if (!voters.every((x) => Object.hasOwn(g.votes, x.name))) return;
  const yes = voters.filter((x) => g.votes[x.name]).length;
  if (2 * yes > voters.length) {
    const chancellor = g.chancellor as string;
    g.lastChancellor = chancellor;
    g.lastPresident = g.president;
    g.lastState = g.state;
    if (player(g, chancellor).id === "HITLER" && g.fascist >= 3) {
      g.state = "FASCIST_VICTORY_ELECTION";
    } else {
      g.state = "LEGISLATIVE_PRESIDENT";
      refill(g);
      g.hand = g.draw.splice(0, 3);
    }
  } else {
    advanceTracker(g);
  }
}

export function presidentDiscard(g: Game, index: number): void {
  assertState(g, "LEGISLATIVE_PRESIDENT");
  assertIndex(index, 3);
  g.discard.push(g.hand.splice(index, 1)[0]);
  g.lastState = g.state;
  g.state = "LEGISLATIVE_CHANCELLOR";
}

export function chancellorEnact(g: Game, index: number): void {
  assertState(g, "LEGISLATIVE_CHANCELLOR");
  assertIndex(index, 2);
  const policy = g.hand.splice(index, 1)[0];
  enact(g, policy);
  g.discard.push(g.hand.splice(0, 1)[0]);
  g.vetoOccurred = false;
  onEnact(g, policy);
}

export function chancellorVeto(g: Game): void {
  assertState(g, "LEGISLATIVE_CHANCELLOR");
  if (g.fascist !== 5) fail("Cannot veto with " + g.fascist + " fascist policies (need 5).");
  if (g.vetoOccurred) fail("Cannot veto again once veto is denied.");
  g.vetoOccurred = true;
  g.state = "LEGISLATIVE_PRESIDENT_VETO";
}

export function presidentVeto(g: Game, allow: boolean): void {
  assertState(g, "LEGISLATIVE_PRESIDENT_VETO");
  assertBool(allow);
  if (allow) {
    g.discard.push(...g.hand);
    g.hand = [];
    advanceTracker(g);
    g.vetoOccurred = false;
  } else {
    g.lastState = g.state;
    g.state = "LEGISLATIVE_CHANCELLOR";
  }
}

export function endTerm(g: Game): void {
  assertState(g, "POST_LEGISLATIVE");
  if (g.electedPresident !== null) {
    g.president = g.electedPresident;
    g.electedPresident = null;
  } else if (g.nextPresident !== null) {
    const seat = g.players.findIndex((p) => p.name === g.nextPresident);
    let i = seat;
    while (!g.players[i].alive) i = (i + 1) % g.players.length;
    g.president = g.players[i].name;
    g.nextPresident = null;
  } else {
    const next = nextAlive(g, g.president);
    if (next === null) fail("No eligible next president.");
    g.president = next;
  }
  g.chancellor = null;
  g.lastState = g.state;
  g.state = "CHANCELLOR_NOMINATION";
  g.round++;
}

export function getPeek(g: Game): Policy[] {
  assertState(g, "PRESIDENTIAL_POWER_PEEK");
  if (g.draw.length < 3) fail("Insufficient cards in the draw deck.");
  return g.draw.slice(0, 3);
}

export function endPeek(g: Game): void {
  assertState(g, "PRESIDENTIAL_POWER_PEEK");
  concludePresidential(g);
}

export function investigate(g: Game, name: string): "FASCIST" | "LIBERAL" {
  assertState(g, "PRESIDENTIAL_POWER_INVESTIGATE");
  const p = player(g, name);
  if (!p.alive) fail("Cannot investigate a dead player (" + name + ").");
  if (p.investigated) fail("Cannot investigate a player twice (" + name + ").");
  g.target = name;
  p.investigated = true;
  concludePresidential(g);
  return p.id === "LIBERAL" ? "LIBERAL" : "FASCIST";
}

export function execute(g: Game, name: string): void {
  assertState(g, "PRESIDENTIAL_POWER_EXECUTION");
  const p = player(g, name);
  if (!p.alive) fail("Cannot execute " + name + " because they are not alive.");
  g.target = name;
  p.alive = false;
  if (p.id === "HITLER") {
    g.lastState = g.state;
    g.state = "LIBERAL_VICTORY_EXECUTION";
  } else {
    concludePresidential(g);
  }
}

export function electPresident(g: Game, name: string): void {
  assertState(g, "PRESIDENTIAL_POWER_ELECTION");
  const p = player(g, name);
  if (!p.alive) fail("Cannot elect " + name + " because they are not alive.");
  if (name === g.president) fail("President cannot elect themselves during a special election.");
  g.target = name;
  g.nextPresident = nextAlive(g, g.president);
  g.electedPresident = name;
  concludePresidential(g);
}

export function isFinished(g: Game): boolean {
  return FINISHED.includes(g.state);
}

// Same keys and values as GameToJSONConverter.convert. org.json drops null values, so nulls are omitted.
export function view(g: Game, userName: string): Record<string, unknown> {
  const me = player(g, userName);
  const showAll = isFinished(g) || me.id === "FASCIST" || (me.id === "HITLER" && g.players.length <= 6);
  const players: Record<string, Record<string, unknown>> = {};
  for (const p of g.players) {
    const role = p.name === userName || showAll ? { id: p.id } : {};
    players[p.name] = { alive: p.alive, ...role, investigated: p.investigated };
  }
  const out: Record<string, unknown> = {
    players,
    playerOrder: g.players.map((p) => p.name),
    president: g.president,
    chancellor: g.chancellor,
    state: g.state,
    lastState: g.lastState,
    lastPresident: g.lastPresident,
    lastChancellor: g.lastChancellor,
    targetUser: g.target,
    electionTracker: g.electionTracker,
    electionTrackerAdvanced: g.trackerAdvanced,
    lastPolicy: g.lastPolicy,
    drawSize: g.draw.length,
    discardSize: g.discard.length,
    fascistPolicies: g.fascist,
    liberalPolicies: g.liberal,
    userVotes: { ...g.votes },
    vetoOccurred: g.vetoOccurred,
  };
  for (const k of Object.keys(out)) {
    if (out[k] === null) delete out[k];
  }
  if (g.state === "LEGISLATIVE_PRESIDENT" && g.president === userName) out.presidentChoices = g.hand.slice();
  if (g.state === "LEGISLATIVE_CHANCELLOR" && g.chancellor === userName) out.chancellorChoices = g.hand.slice();
  if (g.state === "PRESIDENTIAL_POWER_PEEK" && g.president === userName) out.peek = g.draw.slice(0, 3);
  return out;
}
