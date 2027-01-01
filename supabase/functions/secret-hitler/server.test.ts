import { test } from "node:test";
import assert from "node:assert";
import { handle } from "./handler.ts";
import { memoryStore } from "./dev.ts";
import { newGame, isFinished } from "./rules.ts";
import { pushTarget } from "./notify.ts";
import { newBot, botStep } from "./bots.ts";

const token = (c: string) => c.repeat(32);
const call = async (body: object) => {
  const res = await handle(memoryStore, new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  const text = await res.text();
  return { status: res.status, body: text.startsWith("{") ? JSON.parse(text) : text };
};
const newLobby = async () => (await call({ op: "new" })).body as string;

test("seats are kept while away and roles stay private", async () => {
  const lobby = await newLobby();
  const sync = (name: string, extra: object = {}, t = token(name === "ann" ? "a" : "b")) =>
    call({ op: "sync", lobby, name, token: t, since: 0, ...extra });
  await sync("ann");
  await sync("bob", { command: "select-icon", icon: "p2" });
  assert.equal((await sync("ann", {}, token("c"))).status, 403); // name taken
  await sync("ann", { command: "select-icon", icon: "p1" });
  const game = (await sync("ann", { command: "start-game" })).body.packets.at(-1);
  assert.equal(game.type, "game");
  assert.equal(game.playerOrder.length, 5);
  assert.equal((await sync("ann", {}, token("c"))).status, 488); // another device cannot steal the role
  const back = await sync("bob"); // comes back any time
  assert.equal(back.body.packets?.at(-1).type, "game", JSON.stringify(back));
  assert.equal((await call({ op: "login", lobby, name: "bob", token: token("b") })).status, 200);
});

test("a full game with bots reaches game over and then returns to the lobby", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  for (let n = 0; n < 50; n++) {
    const lobby = await newLobby();
    let since = 0;
    let view: any;
    const send = async (extra: object = {}) => {
      const res = await call({ op: "sync", lobby, name: "ann", token: token("a"), since, ...extra });
      assert.equal(res.status, 200);
      since = res.body.rev;
      for (const p of res.body.packets) if (p.type !== "ok" && p.type !== "investigation") view = p;
    };
    await send();
    await send({ command: "select-icon", icon: "p1" });
    await send({ command: "start-game" });
    let over = false;
    for (let step = 0; step < 2000 && !over; step++) {
      t.mock.timers.tick(5000);
      const me = view.players.ann;
      const targets = view.playerOrder.filter((p: string) => p !== "ann" && view.players[p].alive);
      const target = targets[step % targets.length];
      const mine = view.president === "ann";
      let command: object = {};
      if (view.state === "CHANCELLOR_VOTING" && me.alive && view.userVotes.ann === undefined) {
        command = { command: "register-vote", vote: true };
      } else if (view.state === "LEGISLATIVE_CHANCELLOR" && view.chancellor === "ann") {
        command = { command: "register-chancellor-choice", choice: 0 };
      } else if (view.state === "LEGISLATIVE_PRESIDENT_VETO" && mine) {
        command = { command: "president-veto", veto: false };
      } else if (mine) {
        const byState: Record<string, object> = {
          CHANCELLOR_NOMINATION: { command: "nominate-chancellor", target },
          LEGISLATIVE_PRESIDENT: { command: "register-president-choice", choice: 0 },
          PRESIDENTIAL_POWER_PEEK: { command: "register-peek" },
          PRESIDENTIAL_POWER_INVESTIGATE: { command: "get-investigation", target },
          PRESIDENTIAL_POWER_EXECUTION: { command: "register-execution", target },
          PRESIDENTIAL_POWER_ELECTION: { command: "register-special-election", target },
          POST_LEGISLATIVE: { command: "end-term" },
        };
        command = byState[view.state] ?? {};
      }
      await send(command);
      over = /VICTORY/.test(view.state ?? "");
    }
    assert.ok(over, "game " + n + " stuck in " + view.state);
    since = 0; // the client reopens its socket from the game over screen
    await send();
    assert.equal(view.type, "lobby");
  }
});

test("bot-only games at every table size finish", () => {
  const states = new Set<string>();
  for (let n = 5; n <= 10; n++) {
    for (let game = 0; game < 500; game++) {
      const g = newGame(Array.from({ length: n }, (_, i) => "p" + i));
      const bots = g.players.map((p) => newBot(g, p.name));
      for (let step = 0; !isFinished(g); step++) {
        assert.ok(step < 2000 && botStep(g, bots), n + " players stuck in " + g.state);
        states.add(g.state);
      }
    }
  }
  assert.ok(states.size >= 13, [...states].sort().join(" "));
});

test("only a backgrounded player is told it is their turn", async () => {
  const lobby = await newLobby();
  const sent: string[] = [];
  const names = ["a", "b", "c", "d", "e"];
  const sync = async (name: string, extra: object = {}) => {
    const body = { op: "sync", lobby, name, token: token(name), since: 0, ...extra };
    const res = await handle(memoryStore, new Request("http://x", { method: "POST", body: JSON.stringify(body) }),
      { publicKey: "k", push: async (to, message) => void sent.push(to.endpoint.split("/").pop() + " " + message.body) });
    return res.json();
  };
  const keys = { p256dh: "p", auth: "a" };
  for (const [i, name] of names.entries()) {
    await sync(name, { command: "select-icon", icon: "p" + i });
    await sync(name, { command: "subscribe", subscription: { endpoint: "https://web.push.apple.com/" + name, keys } });
  }
  assert.throws(() => pushTarget({ endpoint: "https://evil.test/x", keys }));
  for (const name of ["b", "c", "d", "e"]) await sync(name, { command: "away" });
  const view = (await sync("a", { command: "start-game" })).packets.at(-1);
  assert.deepEqual(sent.map((s) => s[0]).sort(), ["b", "c", "d", "e"]);
  assert.ok(sent.every((s) => /turn|started/.test(s)));

  sent.length = 0;
  for (const name of ["b", "c", "d", "e"]) await sync(name, { command: "away" });
  assert.equal(sent.length, 0); // going away changes nothing
  await sync(view.president, { command: "nominate-chancellor", target: names.find((n) => n !== view.president) });
  assert.ok(sent.length >= 3 && sent.every((s) => s.endsWith("Time to vote.")), sent.join());
});

test("leaving mid-game hands the seat to a bot, and the last person ends the game", async () => {
  const lobby = await newLobby();
  const sync = async (name: string, extra: object = {}) =>
    (await call({ op: "sync", lobby, name, token: token(name), since: 0, ...extra }));
  await sync("a", { command: "select-icon", icon: "p1" });
  await sync("b", { command: "select-icon", icon: "p2" });
  await sync("a", { command: "start-game" });
  await sync("b", { command: "leave" });
  assert.equal((await sync("b")).status, 488);
  let row = (await memoryStore.get(lobby))!.lobby;
  assert.equal(row.bots.length, 4);
  assert.ok(row.game!.players.find((p) => p.name === "b")!.cpu);
  await sync("a", { command: "leave" });
  row = (await memoryStore.get(lobby))!.lobby;
  assert.equal(row.game, null);
});
