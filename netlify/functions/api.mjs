import { getStore } from "@netlify/blobs";
import { randomBytes } from "node:crypto";

export const config = { path: "/api" };

const LEGACY_KEY = "group"; // the original single group, whose links carry no group id
const TRIES = 10;
const code = (n = 9) => randomBytes(n).toString("base64url");
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const clean = (s, max) => String(s ?? "").trim().slice(0, max);

// one big circle: shuffle, each gives to the next, so nobody gets themselves and no two just swap
function drawCircle(n) {
  const o = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  const map = Array(n);
  o.forEach((p, i) => (map[p] = o[(i + 1) % n]));
  return map;
}

// one entry per person, in the same order as names, codes and invites
const PER_PERSON = { wishes: "", guesses: -1, bingo: 0, bingoFull: 0, vibes: "", seen: 0, swaps: 0, resets: 0 };
const fill = (g) => { for (const [f, empty] of Object.entries(PER_PERSON)) g[f] ||= g.names.map(() => empty); return g; };

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const store = globalThis.__localStore || getStore({ name: "santa", consistency: "strong" });
  let body;
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }

  if (body.action === "create") return create(store, body);

  if (body.g !== undefined && !/^[\w-]{12}$/.test(body.g)) return json({ error: "This link doesn't match any group." }, 404);
  const key = body.g ? `g-${body.g}` : LEGACY_KEY;
  // Everyone in a group shares one blob, so only save if nobody else saved since we loaded it; otherwise reload and redo.
  for (let i = 0; i < TRIES; i++) {
    if (i) await new Promise((r) => setTimeout(r, Math.random() * Math.min(1000, 40 * 2 ** i)));
    const found = await store.getWithMetadata(key, { type: "json" });
    if (!found) return json({ error: "This group doesn't exist any more." }, 404);
    const { out, status, save, remove } = act(fill(found.data), body);
    if (remove) await store.delete(key);
    if (!save || (await store.setJSON(key, found.data, { onlyIfMatch: found.etag })).modified) return json(out, status);
  }
  return json({ error: "Busy right now. Please try again." }, 503);
};

async function create(store, body) {
  const names = (body.names || []).map((n) => clean(n, 30)).filter(Boolean);
  if (names.length < 3 || names.length > 30) return json({ error: "Add between 3 and 30 names." }, 400);
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) return json({ error: "Each name needs to be different." }, 400);
  const id = code();
  const g = fill({
    adminKey: code(12),
    names,
    codes: names.map(() => null), // private keys, made when each person claims their invite
    invites: names.map(() => code()),
    map: drawCircle(names.length),
    budget: clean(body.budget, 40),
    date: clean(body.date, 10),
    revealed: false,
    guessOpen: false,
    tz: cleanTz(body.tz),
    msgs: [],
  });
  const { modified } = await store.setJSON(`g-${id}`, g, { onlyIfNew: true });
  return modified ? json({ g: id, a: g.adminKey }) : json({ error: "Please try again." }, 503);
}

const fail = (error, status = 400) => ({ out: { error }, status });

// Applies one request to the group in memory. May run more than once per request, so it must not touch the store.
function act(g, body) {
  const { action } = body;

  // ---------- organizer ----------
  if (ADMIN.includes(action)) {
    if (body.a !== g.adminKey) return fail("That organizer link isn't right.", 403);
    if (action === "reset") return { out: { ok: true }, remove: true };
    if (action === "adminUpdate") {
      if ("budget" in body) g.budget = clean(body.budget, 40);
      if ("date" in body) g.date = clean(body.date, 10);
      if ("revealed" in body) g.revealed = !!body.revealed;
      if ("guessOpen" in body) g.guessOpen = !!body.guessOpen;
      if (body.tz) g.tz = cleanTz(body.tz);
    }
    if (EDITS.includes(action)) {
      const error = edit(g, body);
      if (error) return fail(error);
    }
    return { out: adminView(g), save: action !== "admin" };
  }

  // ---------- invite ----------
  if (action === "claim") {
    const p = body.i ? (g.invites || []).indexOf(body.i) : -1;
    if (p < 0) return fail("This invite was already used or replaced. Open the private link you saved, or ask the organizer for a new invite.", 403);
    g.invites[p] = null;
    g.codes[p] = code();
    return { out: { k: g.codes[p] }, save: true };
  }

  // ---------- participant ----------
  const me = body.k ? g.codes.indexOf(body.k) : -1; // unclaimed codes are null, so an empty key must not match
  if (me < 0) return fail("This link doesn't work any more. Ask the organizer for a new invite.", 403);
  const giftee = g.map[me];
  const santa = g.map.indexOf(me);
  let changed = false;

  if (action === "wish") { g.wishes[me] = clean(body.text, 1500); changed = true; }
  if (action === "quiz") {
    if (!VIBES.includes(body.vibe)) return fail("Unknown vibe.");
    g.vibes[me] = body.vibe; changed = true;
  }
  if (action === "bingo") {
    // 9 squares stored as a bitmask, one bit per prompt; private to each person
    const c = Number(body.cells);
    if (!Number.isInteger(c) || c < 0 || c > 511) return fail("Bad card.");
    g.bingo[me] = c; changed = true;
    // remember when someone first fills their whole card (kept even if they untick later)
    if (c === 511 && !g.bingoFull[me]) g.bingoFull[me] = Date.now();
  }
  if (action === "guess") {
    if (g.revealed) return fail("Guessing closed at the big reveal.");
    if (!guessingOpen(g)) return fail("Guessing opens on gift swap day. No peeking!");
    const w = g.names.indexOf(body.who);
    if (w < 0 || w === me) return fail("Pick someone else.");
    g.guesses[me] = w; changed = true;
  }
  if (action === "send") {
    const text = clean(body.text, 500);
    if (text) {
      // thread is keyed by the giver; "from" says which side wrote it
      const pair = body.to === "giftee" ? me : santa;
      const from = body.to === "giftee" ? "santa" : "giftee";
      g.msgs.push({ pair, from, text, t: Date.now() });
      if (g.msgs.length > 2000) g.msgs = g.msgs.slice(-2000);
      changed = true;
    }
  }
  if (!g.seen[me]) { g.seen[me] = Date.now(); changed = true; }

  const thread = (pair) => g.msgs.filter((m) => m.pair === pair).map(({ from, text, t }) => ({ from, text, t }));
  return { save: changed, out: {
    name: g.names[me],
    giftee: g.names[giftee],
    gifteeWish: g.wishes[giftee],
    myWish: g.wishes[me],
    toGiftee: thread(me),      // me as Santa
    fromSanta: thread(santa),  // me as giftee
    santaName: g.revealed ? g.names[santa] : null,
    budget: g.budget, date: g.date, revealed: g.revealed,
    me, names: g.names,
    myGuess: g.guesses[me],
    guessOpen: guessingOpen(g),
    guessCount: g.guesses.filter((x) => x >= 0).length,
    myVibe: g.vibes[me], gifteeVibe: g.vibes[giftee],
    myBingo: g.bingo[me] || 0,
    bingoRace: bingoRace(g),
    status: g.names.map((n, i) => ({ name: n, joined: g.seen[i] > 0, wish: !!g.wishes[i], vibe: g.vibes[i] || "", guessed: g.guesses[i] >= 0 })),
    reveal: g.revealed ? g.names.map((n, i) => ({ santa: n, giftee: g.names[g.map[i]] })) : null,
    board: g.revealed ? leaderboard(g) : null,
    swaps: g.swaps[me], resets: g.resets[me],
  } };
}

const EDITS = ["rename", "addPerson", "removePerson", "reinvite"];
const ADMIN = ["admin", "adminUpdate", "reset", ...EDITS];

function adminView(g) {
  return {
    // private codes only go out for the original group, which was made before invites existed
    people: g.names.map((name, i) => ({ name, invite: g.invites?.[i], code: g.invites ? undefined : g.codes[i], joined: g.seen[i] > 0, wish: !!g.wishes[i], vibe: g.vibes[i], guessed: g.guesses[i] >= 0 })),
    oneTime: !!g.invites,
    budget: g.budget, date: g.date, revealed: g.revealed,
    guessOpen: guessingOpen(g), guessForced: !!g.guessOpen,
    bingoRace: bingoRace(g),
  };
}

// Changes the group after the draw. Returns an error message, or nothing if it worked.
function edit(g, { action, name, to }) {
  const p = action === "addPerson" ? -1 : g.names.indexOf(name);
  if (p < 0 && action !== "addPerson") return "That person isn't in the group.";

  if (action === "reinvite") {
    if (!g.invites) return "This group uses permanent links.";
    if (g.codes[p]) g.resets[p]++; // shown to that person, so a reset is never silent
    g.codes[p] = null;
    g.invites[p] = code();
    g.seen[p] = 0;
    return;
  }
  if (g.revealed) return "The Santas are already revealed, so the group can't change.";

  if (action === "removePerson") {
    if (g.names.length <= 3) return "A group needs at least 3 people.";
    const santa = g.map.indexOf(p);
    changeGiftee(g, santa, g.map[p]);
    g.msgs = g.msgs.filter((m) => m.pair !== p);
    for (const f of ["names", "codes", "invites", "map", ...Object.keys(PER_PERSON)]) g[f]?.splice(p, 1);
    const shift = (i) => (i > p ? i - 1 : i);
    g.map = g.map.map(shift);
    g.guesses = g.guesses.map((i) => (i === p ? -1 : shift(i)));
    for (const m of g.msgs) m.pair = shift(m.pair);
    return;
  }

  const next = clean(to, 30);
  if (!next) return "Type a name first.";
  if (g.names.some((n, i) => i !== p && n.toLowerCase() === next.toLowerCase())) return "Each name needs to be different.";
  if (action === "rename") { g.names[p] = next; return; }

  if (g.names.length >= 30) return "A group can have up to 30 people.";
  const santa = Math.floor(Math.random() * g.names.length);
  const added = g.names.push(next) - 1;
  g.codes.push(g.invites ? null : code());
  g.invites?.push(code());
  for (const [f, empty] of Object.entries(PER_PERSON)) g[f].push(empty);
  g.map.push(g.map[santa]);
  changeGiftee(g, santa, added);
}

function changeGiftee(g, santa, giftee) {
  g.map[santa] = giftee;
  g.msgs = g.msgs.filter((m) => m.pair !== santa); // the new giftee must not see the old one's chat
  if (g.seen[santa]) g.swaps[santa]++;
}

// Who filled their whole bingo card, in order. Only names and times, never what's on anyone's card.
function bingoRace(g) {
  return g.bingoFull.map((t, i) => ({ name: g.names[i], t })).filter((x) => x.t).sort((a, b) => a.t - b.t);
}

// Guessing opens on gift swap day (in the organizer's timezone) or when the organizer opens it early.
function guessingOpen(g) {
  if (g.revealed) return false;
  if (g.guessOpen) return true;
  if (!g.date) return false;
  let today;
  try { today = new Date().toLocaleDateString("en-CA", { timeZone: g.tz || "UTC" }); }
  catch { today = new Date().toISOString().slice(0, 10); }
  return today >= g.date;
}
function cleanTz(tz) {
  try { new Intl.DateTimeFormat("en", { timeZone: String(tz) }); return String(tz).slice(0, 60); } catch { return "UTC"; }
}

const VIBES = ["cozy", "snack", "glam", "gadget", "book", "wild", "craft", "spa", "disco", "party"];

// Sherlock: guessed your own Santa (+3). Sneaky Santa: your giftee guessed someone else (+1).
function leaderboard(g) {
  const santaOf = (i) => g.map.indexOf(i);
  return g.names.map((name, i) => {
    const guess = g.guesses[i];
    const sherlock = guess >= 0 && guess === santaOf(i);
    const gg = g.guesses[g.map[i]];
    const sneaky = gg >= 0 && gg !== i;
    return {
      name, points: (sherlock ? 3 : 0) + (sneaky ? 1 : 0), sherlock, sneaky,
      guessed: guess >= 0 ? g.names[guess] : null, santa: g.names[santaOf(i)], giftee: g.names[g.map[i]],
    };
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}
