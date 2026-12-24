import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/api.mjs";
import { localStore } from "../local-store.mjs";

let db;
beforeEach(() => { db = {}; globalThis.__localStore = localStore(db); });

async function call(action, extra = {}) {
  const r = await handler(new Request("http://x/api", { method: "POST", body: JSON.stringify({ action, ...extra }) }));
  return { ...(await r.json()), status: r.status };
}
const people = (n) => Array.from({ length: n }, (_, i) => `P${i}`);
async function group(n) {
  const { g, a } = await call("create", { names: people(n) });
  const keys = {};
  for (const p of (await call("admin", { g, a })).people) keys[p.name] = (await call("claim", { g, i: p.invite })).k;
  return { g, a, keys };
}
function assertOneCircle(map) {
  const seen = new Set();
  for (let i = 0; !seen.has(i); i = map[i]) seen.add(i);
  assert.equal(seen.size, map.length);
}

test("20 people guessing at once are all saved", async () => {
  const { g, a, keys } = await group(20);
  await call("adminUpdate", { g, a, guessOpen: true });
  const names = Object.keys(keys);
  const all = () => Promise.all(names.map((n, i) => call("guess", { g, k: keys[n], who: names[(i + 1) % 20] })));
  assert.ok((await all()).every((r) => r.status === 200));
  assert.deepEqual(db[`g-${g}`].guesses, names.map((_, i) => (i + 1) % 20));

  // the same load without conditional writes loses guesses, so this test really covers the bug
  db[`g-${g}`].guesses = names.map(() => -1);
  const real = globalThis.__localStore;
  globalThis.__localStore = { ...real, setJSON: (k, v) => real.setJSON(k, v) };
  await all();
  assert.ok(db[`g-${g}`].guesses.includes(-1));
});

test("groups are separate and create never touches the original group", async () => {
  const one = await group(3), two = await group(3);
  assert.equal((await call("me", { g: two.g, k: one.keys.P0 })).status, 403);
  assert.equal((await call("admin", { g: two.g, a: one.a })).status, 403);
  assert.ok(!("group" in db));
  assert.equal((await call("admin", { a: one.a })).status, 404);
  await call("reset", { g: one.g, a: one.a });
  assert.deepEqual(Object.keys(db), [`g-${two.g}`]);
});

test("the original group keeps working", async () => {
  db.group = { adminKey: "A", names: ["X", "Y", "Z"], codes: ["x", "y", "z"], map: [1, 2, 0], budget: "", date: "", revealed: false, guessOpen: true, wishes: ["", "", ""], seen: [0, 0, 0], msgs: [] };
  assert.equal((await call("wish", { k: "x", text: "socks" })).myWish, "socks");
  assert.equal((await call("guess", { k: "x", who: "Z" })).myGuess, 2);
  assert.equal((await call("admin", { a: "A" })).people[0].code, "x");
  const added = await call("addPerson", { a: "A", to: "W" });
  assert.equal((await call("me", { k: added.people[3].code })).name, "W");
});

test("invites work once, and a new invite cancels the old link", async () => {
  const { g, a } = await call("create", { names: people(3) });
  const invite = (await call("admin", { g, a })).people[0].invite;
  assert.equal((await call("me", { g })).status, 403);
  assert.equal((await call("me", { g, k: null })).status, 403);
  assert.equal((await call("claim", { g })).status, 403);
  const { k } = await call("claim", { g, i: invite });
  assert.equal((await call("claim", { g, i: invite })).status, 403);
  assert.equal((await call("claim", { g, i: null })).status, 403);
  assert.equal((await call("me", { g, k })).resets, 0);
  assert.ok(!JSON.stringify(await call("admin", { g, a })).includes(k));

  const again = (await call("reinvite", { g, a, name: "P0" })).people[0].invite;
  assert.equal((await call("me", { g, k })).status, 403);
  const next = await call("claim", { g, i: again });
  assert.equal((await call("me", { g, k: next.k })).resets, 1);
});

test("adding and removing people changes only what it has to", async () => {
  const { g, a, keys } = await group(6);
  const key = `g-${g}`;
  await call("adminUpdate", { g, a, guessOpen: true });
  for (const [n, k] of Object.entries(keys)) {
    await call("wish", { g, k, text: `wish ${n}` });
    await call("guess", { g, k, who: n === "P0" ? "P1" : "P0" });
    await call("send", { g, k, to: "giftee", text: `from ${n}` });
  }
  // everything by name, so positions moving doesn't matter
  const view = () => { const d = db[key]; return Object.fromEntries(d.names.map((n, i) => [n, {
    giftee: d.names[d.map[i]], wish: d.wishes[i], guess: d.names[d.guesses[i]], swaps: d.swaps[i], chat: d.msgs.filter((m) => m.pair === i).map((m) => m.text).join() }])); };

  for (let step = 0; step < 40; step++) {
    const before = view(), names = Object.keys(before);
    const adding = names.length <= 3 || (names.length < 9 && Math.random() < 0.5);
    const name = adding ? `New${step}` : names[Math.floor(Math.random() * names.length)];
    const r = await call(adding ? "addPerson" : "removePerson", adding ? { g, a, to: name } : { g, a, name });
    assert.equal(r.status, 200);
    assertOneCircle(db[key].map);
    const after = view();
    const affected = Object.keys(after).filter((n) => before[n] && before[n].giftee !== after[n].giftee);
    assert.equal(affected.length, 1);
    for (const n of Object.keys(after)) {
      if (!before[n]) continue;
      assert.equal(after[n].wish, before[n].wish);
      assert.equal(after[n].guess, before[n].guess === name ? undefined : before[n].guess);
      assert.equal(after[n].chat, n === affected[0] ? "" : before[n].chat);
    }
    for (const [n, k] of Object.entries(keys)) if (after[n]) assert.equal((await call("me", { g, k })).name, n);
  }
});

test("edits are checked", async () => {
  const { g, a } = await group(3);
  assert.equal((await call("removePerson", { g, a, name: "P0" })).status, 400);
  assert.equal((await call("rename", { g, a, name: "P0", to: "p1" })).status, 400);
  assert.equal((await call("rename", { g, a, name: "P0", to: "p0" })).people[0].name, "p0");
  assert.equal((await call("addPerson", { g, a: "nope", to: "Q" })).status, 403);
  await call("adminUpdate", { g, a, revealed: true });
  assert.equal((await call("addPerson", { g, a, to: "Q" })).status, 400);
});
