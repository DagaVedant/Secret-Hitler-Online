import { test } from "node:test";
import assert from "node:assert";
import {
  newGame,
  nominateChancellor,
  registerVote,
  presidentDiscard,
  chancellorEnact,
  endTerm,
  view,
  isFinished,
} from "./rules.ts";
import type { Game } from "./rules.ts";

const names = (n: number): string[] => Array.from({ length: n }, (_, i) => "p" + i);

// Nominate a chancellor and have every living player vote.
function election(g: Game, chancellor: string, vote: boolean): void {
  nominateChancellor(g, chancellor);
  for (const p of g.players) if (p.alive) registerVote(g, p.name, vote);
}

// A living player who is not the president, the last chancellor, the last president, or Hitler.
function safeNominee(g: Game): string {
  const p = g.players.find(
    (x) => x.alive && x.name !== g.president && x.name !== g.lastChancellor && x.name !== g.lastPresident && x.id !== "HITLER",
  );
  if (!p) throw new Error("no nominee");
  return p.name;
}

test("role counts for 5 to 10 players", () => {
  const fascists = [1, 1, 2, 2, 3, 3];
  const liberals = [3, 4, 4, 5, 5, 6];
  for (let n = 5; n <= 10; n++) {
    const g = newGame(names(n));
    const count = (id: string) => g.players.filter((p) => p.id === id).length;
    assert.strictEqual(g.players.length, n);
    assert.strictEqual(count("HITLER"), 1);
    assert.strictEqual(count("FASCIST"), fascists[n - 5]);
    assert.strictEqual(count("LIBERAL"), liberals[n - 5]);
    assert.strictEqual(g.state, "CHANCELLOR_NOMINATION");
    assert.strictEqual(g.lastState, "SETUP");
    assert.strictEqual(g.lastPolicy, "FASCIST");
    assert.strictEqual(g.draw.length + g.discard.length + g.hand.length, 17);
  }
  assert.throws(() => newGame(names(4)), Error);
  assert.throws(() => newGame(names(11)), Error);
});

test("passing vote starts the legislative session", () => {
  const g = newGame(names(5));
  election(g, "p1", true);
  assert.strictEqual(g.state, "LEGISLATIVE_PRESIDENT");
  assert.strictEqual(g.hand.length, 3);
  assert.strictEqual(g.lastChancellor, "p1");
  assert.strictEqual(g.lastPresident, "p0");
});

test("failing vote advances the election tracker", () => {
  const g = newGame(names(5));
  election(g, "p1", false);
  assert.strictEqual(g.state, "POST_LEGISLATIVE");
  assert.strictEqual(g.electionTracker, 1);
  assert.strictEqual(g.trackerAdvanced, true);
  assert.strictEqual(g.fascist + g.liberal, 0);
});

test("three failed elections enact the top card", () => {
  const g = newGame(names(5));
  g.draw[0] = "FASCIST";
  for (let i = 0; i < 3; i++) {
    if (i > 0) endTerm(g);
    election(g, safeNominee(g), false);
  }
  assert.strictEqual(g.fascist, 1);
  assert.strictEqual(g.liberal, 0);
  assert.strictEqual(g.electionTracker, 0);
  assert.strictEqual(g.lastPolicy, "FASCIST");
  assert.strictEqual(g.draw.length, 16);
  assert.strictEqual(g.state, "POST_LEGISLATIVE");
});

test("electing Hitler after 3 fascist policies wins", () => {
  const g = newGame(names(7));
  const hitler = (g.players.find((p) => p.id === "HITLER") as { name: string }).name;
  g.fascist = 3;
  if (g.president === hitler) g.president = g.players.find((p) => p.name !== hitler)!.name;
  election(g, hitler, true);
  assert.strictEqual(g.state, "FASCIST_VICTORY_ELECTION");
  assert.strictEqual(isFinished(g), true);
});

test("six fascist policies end the game", () => {
  const g = newGame(names(5));
  g.fascist = 5;
  g.draw.splice(0, 3, "FASCIST", "FASCIST", "FASCIST");
  election(g, safeNominee(g), true);
  presidentDiscard(g, 0);
  chancellorEnact(g, 0);
  assert.strictEqual(g.fascist, 6);
  assert.strictEqual(g.state, "FASCIST_VICTORY_POLICY");
  assert.strictEqual(isFinished(g), true);
});

test("view hides roles from a liberal", () => {
  const g = newGame(names(7));
  const liberal = (g.players.find((p) => p.id === "LIBERAL") as { name: string }).name;
  const v = view(g, liberal) as { players: Record<string, Record<string, unknown>> };
  for (const p of g.players) {
    if (p.name === liberal) assert.strictEqual(v.players[p.name].id, "LIBERAL");
    else assert.strictEqual("id" in v.players[p.name], false);
  }
  assert.strictEqual("chancellor" in v, false);
  assert.strictEqual(v.players[liberal].alive, true);
});
