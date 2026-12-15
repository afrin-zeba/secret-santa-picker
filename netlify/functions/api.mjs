import { getStore } from "@netlify/blobs";
import { randomBytes } from "node:crypto";

export const config = { path: "/api" };

const KEY = "group";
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

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const store = globalThis.__localStore || getStore({ name: "santa", consistency: "strong" });
  let body;
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const g = await store.get(KEY, { type: "json" });
  const save = (x) => store.setJSON(KEY, x);
  const { action } = body;

  // ---------- organizer ----------
  if (action === "status") return json({ exists: !!g });

  if (action === "create") {
    if (g && body.a !== g.adminKey) return json({ error: "Already set up. Use your organizer link." }, 403);
    const names = (body.names || []).map((n) => clean(n, 30));
    if (names.length < 3 || names.length > 30 || names.some((n) => !n)) return json({ error: "Fill in every name." }, 400);
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) return json({ error: "Each name needs to be different." }, 400);
    const ng = {
      adminKey: g?.adminKey || code(12),
      names,
      codes: names.map(() => code()),
      map: drawCircle(names.length),
      budget: clean(body.budget, 40),
      date: clean(body.date, 10),
      revealed: false,
      guessOpen: false,
      tz: cleanTz(body.tz),
      wishes: names.map(() => ""),
      guesses: names.map(() => -1),
      bingo: names.map(() => 0),
      bingoFull: names.map(() => 0),
      vibes: names.map(() => ""),
      seen: names.map(() => 0),
      msgs: [],
    };
    await save(ng);
    return json({ a: ng.adminKey });
  }

  if (!g) return json({ error: "Not set up yet." }, 404);

  if (action === "admin" || action === "adminUpdate" || action === "reset") {
    if (body.a !== g.adminKey) return json({ error: "That organizer link isn't right." }, 403);
    if (action === "reset") { await store.delete(KEY); return json({ ok: true }); }
    if (action === "adminUpdate") {
      if ("budget" in body) g.budget = clean(body.budget, 40);
      if ("date" in body) g.date = clean(body.date, 10);
      if ("revealed" in body) g.revealed = !!body.revealed;
      if ("guessOpen" in body) g.guessOpen = !!body.guessOpen;
      if (body.tz) g.tz = cleanTz(body.tz);
      await save(g);
    }
    return json({
      people: g.names.map((name, i) => ({ name, code: g.codes[i], joined: g.seen[i] > 0, wish: !!g.wishes[i], vibe: g.vibes?.[i] || "", guessed: (g.guesses?.[i] ?? -1) >= 0 })),
      budget: g.budget, date: g.date, revealed: g.revealed,
      guessOpen: guessingOpen(g), guessForced: !!g.guessOpen,
      bingoRace: bingoRace(g),
    });
  }

  // ---------- participant ----------
  const me = g.codes.indexOf(body.k);
  if (me < 0) return json({ error: "This link doesn't match anyone. Ask the organizer for yours." }, 403);
  const giftee = g.map[me];
  const santa = g.map.indexOf(me);
  g.guesses ||= g.names.map(() => -1);
  g.vibes ||= g.names.map(() => "");
  g.bingo ||= g.names.map(() => 0);
  g.bingoFull ||= g.names.map(() => 0);
  let changed = false;

  if (action === "wish") { g.wishes[me] = clean(body.text, 1500); changed = true; }
  if (action === "quiz") {
    if (!VIBES.includes(body.vibe)) return json({ error: "Unknown vibe." }, 400);
    g.vibes[me] = body.vibe; changed = true;
  }
  if (action === "bingo") {
    // 9 squares stored as a bitmask, one bit per prompt; private to each person
    const c = Number(body.cells);
    if (!Number.isInteger(c) || c < 0 || c > 511) return json({ error: "Bad card." }, 400);
    g.bingo[me] = c; changed = true;
    // remember when someone first fills their whole card (kept even if they untick later)
    if (c === 511 && !g.bingoFull[me]) g.bingoFull[me] = Date.now();
  }
  if (action === "guess") {
    if (g.revealed) return json({ error: "Guessing closed at the big reveal." }, 400);
    if (!guessingOpen(g)) return json({ error: "Guessing opens on gift swap day. No peeking!" }, 400);
    const w = Number(body.who);
    if (!Number.isInteger(w) || w < 0 || w >= g.names.length || w === me) return json({ error: "Pick someone else." }, 400);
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
  if (changed) await save(g);

  const thread = (pair) => g.msgs.filter((m) => m.pair === pair).map(({ from, text, t }) => ({ from, text, t }));
  return json({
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
  });
};

// Who filled their whole bingo card, in order. Only names and times, never what's on anyone's card.
function bingoRace(g) {
  return (g.bingoFull || []).map((t, i) => ({ name: g.names[i], t })).filter((x) => x.t).sort((a, b) => a.t - b.t);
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
