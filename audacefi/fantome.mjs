#!/usr/bin/env node
// Portefeuilles papier (« fantôme »), refait le 21/12/2026 après la revue complète de la saison 6.
// Il ne passe aucun ordre et ne lit aucune clé de portefeuille.
//
// Chaque portefeuille suit exactement les règles du vrai bot (lib/regles.mjs, la même source que bot.mjs), avec
// une seule différence, pour mesurer l'effet de cette différence et rien d'autre :
//   temoin   règles du bot, sans changement : il doit suivre le vrai bot de près, sinon la mesure est faussée ;
//   liq2m    liquidité minimale 2 M$ au lieu de 1 M$ ;
//   h1-25    hausse minimale de +2,5 % sur 1 h au lieu de +2 % ;
//   veille   garde ses positions pendant la veille du Mac (pas de vente avant veille, achat permis au réveil) ;
//   sanspic  pas d'achat après une hausse de plus de 1 % en 5 min (ajouté le 23/12, commence avec la saison 8) ;
//   peuchers n'achète que les jetons dont un échange coûte 0,35 % au plus, devis Jupiter pris au moment de l'achat
//            (ajouté le 24/12, commence avec la saison 8) ;
//   sansfiltre garde les signaux que le filtre anti-faux signal du bot écarte (28/12, commence avec la saison 9) : mesure
//            ce que ce filtre change ;
//   hasard   achète au hasard parmi les jetons liquides, sans condition de hausse : dit si choisir les plus fortes
//            hausses rapporte vraiment quelque chose.
//
// Mêmes données et mêmes moments que le vrai bot : le fantôme lit l'instantané du marché que bot.mjs écrit à chaque
// cycle (journal/marche-dernier.json) et ne fait aucune requête à GeckoTerminal. Prix d'exécution : prix AudaceFI,
// frais AudaceFI de 0,1 % ; le résultat avec les coûts réels (REAL_COST, lib/trades.mjs) est estimé sur le volume échangé.
// Le coût de chaque jeton est aussi mesuré à l'achat (lib/couts.mjs) : la colonne « coût par jeton » du bilan s'en sert.
// Les prix AudaceFI vus à chaque cycle sont gardés dans journal/prix-audacefi.jsonl, à côté de ceux du marché.
// Différences restantes avec le vrai bot : pas de position SOL de fin de saison, pas d'échec d'ordre.
//
//   node fantome.mjs            en boucle (service com.teo.audacefi-fantome sur le Mac)
//   node fantome.mjs --bilan    tableau des portefeuilles pour la saison en cours, sans rien changer
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PublicKey } from "@solana/web3.js";
import { ROOT, api, getBench } from "./lib/client.mjs";
import { conn } from "./lib/execute.mjs";
import { deriveAta, deriveBenchPdas } from "./lib/bench.mjs";
import { makeConfig, isCandidate, isLiquid, exitDecision, checkMarketGap, gapText } from "./lib/regles.mjs";
import { updateDay, drawdownFromDayHighPct } from "./lib/discipline.mjs";
import { REAL_COST, REAL_COST_TXT, readTrades } from "./lib/trades.mjs";
import { swapCost } from "./lib/couts.mjs";
import { loadMarket, marketAdvantage } from "./lib/marche.mjs";

const BOOKS = [
  { id: "temoin", label: "témoin (règles du bot)", rules: {}, sleepSell: true },
  { id: "liq2m", label: "liquidité 2 M$", rules: { minLiquidityUsd: 2e6 }, sleepSell: true },
  { id: "h1-25", label: "hausse 1 h +2,5 %", rules: { minChangeH1: 2.5 }, sleepSell: true },
  { id: "veille", label: "garde pendant la veille", rules: {}, sleepSell: false },
  { id: "sanspic", label: "pas de pic sur 5 min", rules: { maxChangeM5: 1 }, sleepSell: true },
  { id: "peuchers", label: "jetons peu chers (0,35 %)", rules: { maxSwapCost: 0.0035 }, sleepSell: true },
  { id: "sansfiltre", label: "sans filtre faux signal", rules: { maxMarketGap: Infinity }, sleepSell: true },
  { id: "hasard", label: "hasard parmi les liquides", rules: {}, sleepSell: true, random: true },
];
const FEE = 0.001; // frais AudaceFI par échange
const CAPITAL = 10000;
const SOL_MAINNET = "So11111111111111111111111111111111111111112";

const J = join(ROOT, "journal");
mkdirSync(J, { recursive: true });
// FANTOME_DIR et FANTOME_SNAP servent aux essais (dossier de travail et instantané à lire).
const OUT = process.env.FANTOME_DIR ?? J;
const STATE_FILE = join(OUT, "fantome-state.json");
const LOG_FILE = join(OUT, "fantome.log");
const TRADES_FILE = join(OUT, "fantome-trades.jsonl");
const PRICES_FILE = join(OUT, "prix-audacefi.jsonl");
const SNAP_LAST = process.env.FANTOME_SNAP ?? join(J, "marche-dernier.json");
const BOT_LOG = join(J, "bot.log");
const DONE_FILE = join(OUT, "fantome-veille-ok");

function log(msg) {
  const line = `${new Date().toISOString()} [FANT] ${msg}`;
  console.log(line);
  appendFileSync(LOG_FILE, line + "\n");
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Valeur du vrai bot au plus près d'un instant donné, lue dans son journal.
function liveValueAt(iso) {
  try {
    const lines = readFileSync(BOT_LOG, "utf8").trim().split("\n");
    let last = null;
    for (const l of lines) {
      const m = l.match(/^(\S+) \[LIVE\] valeur ([\d.]+) USDC/);
      if (!m) continue;
      if (iso && m[1] > iso) return last ?? { at: m[1], value: Number(m[2]) };
      last = { at: m[1], value: Number(m[2]) };
    }
    return last;
  } catch { return null; }
}

const newBook = (def, ts) => ({ id: def.id, usdc: CAPITAL, positions: {}, cooldowns: {}, volume: 0, nSwaps: 0, startedAt: ts,
  day: null, dayStartValue: null, haltedDay: null });
function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); }
  catch { return { version: 2, seasonId: null, lastSnapTs: null, books: {}, history: [] }; }
}
function saveState(st) {
  writeFileSync(STATE_FILE + ".tmp", JSON.stringify(st, null, 2));
  renameSync(STATE_FILE + ".tmp", STATE_FILE);
}

async function audacePrices(mints) {
  if (!mints.length) return {};
  try {
    const r = await api(`/v1/market/prices?mints=${mints.join(",")}`);
    const out = {};
    for (const [m, p] of Object.entries(r.prices ?? {})) if (p.status === "priced" && p.priceUsd > 0) out[m] = p.priceUsd;
    return out;
  } catch (e) { log(`prix AudaceFI indisponibles (${e.message})`); return {}; }
}

// Le coffre AudaceFI doit pouvoir livrer le jeton, comme pour le vrai bot (sinon le témoin achèterait ce que le bot ne peut pas).
let bench = null;
const vaultCache = new Map();
async function vaultCanPay(mint, usdcIn, priceUsd) {
  bench ??= await getBench();
  const m = bench.mints.find((x) => x.mintMainnet === mint);
  if (!m) return false;
  if (!vaultCache.has(mint)) {
    const auth = deriveBenchPdas(new PublicKey(bench.programId)).vaultAuthority;
    vaultCache.set(mint, conn.getTokenAccountBalance(deriveAta(new PublicKey(m.mintDevnet), auth))
      .then((b) => Number(b.value.uiAmountString)).catch((e) => (/could not find account|Invalid param/i.test(e.message) ? 0 : null)));
  }
  const qty = await vaultCache.get(mint);
  return qty === null ? null : qty * priceUsd >= usdcIn * 1.2;
}

// Coût d'un échange du jeton, gardé 1 h (4 min après un échec). null = inconnu.
const costCache = new Map();
async function costOf(mint, symbol) {
  const c = costCache.get(mint);
  if (c && Date.now() < c.until) return c.cost;
  let cost = null;
  try { cost = await swapCost(mint, 1500, { essais: 2 }); }
  catch (e) { log(`coût de ${symbol} non mesuré (${e.message})`); }
  costCache.set(mint, { cost, until: Date.now() + (cost === null ? 4 : 60) * 60e3 });
  return cost;
}

// Hasard reproductible : même instantané et même portefeuille donnent le même tirage.
function rng(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 2 ** 32; };
}

const valueOf = (book, px) => {
  let v = book.usdc;
  for (const [m, pos] of Object.entries(book.positions)) { const p = px(m); if (!p) return null; v += pos.qty * p; }
  return v;
};
const record = (book, t) => {
  // Coût réel cumulé, au coût mesuré du jeton (REAL_COST s'il est inconnu ou pour les échanges d'avant le 24/12).
  book.realCost = (book.realCost ?? book.volume * REAL_COST) + t.usdc * (t.cost ?? REAL_COST);
  book.nSwaps += 1;
  book.volume += t.usdc;
  appendFileSync(TRADES_FILE, JSON.stringify({ ts: new Date().toISOString(), book: book.id, ...t }) + "\n");
};
// cooldown = false : vente avant veille. Comme pour le vrai bot, elle n'interdit pas le rachat du jeton au réveil.
function sell(book, m, p, reason, fraction, now, blog, cooldown = true) {
  const pos = book.positions[m];
  const qty = pos.qty * fraction;
  const gross = qty * p;
  const got = gross * (1 - FEE);
  const basis = pos.costBasis * fraction;
  book.usdc += got;
  blog(`SORTIE ${pos.symbol} : ${reason} | reçu ${got.toFixed(2)} USDC, résultat ${got - basis >= 0 ? "+" : ""}${(got - basis).toFixed(2)}`);
  record(book, { side: "sell", token: pos.symbol, mint: m, priceUsd: p, usdc: got, pnl: got - basis, reason, fraction, cost: pos.cost });
  if (fraction < 1) { pos.qty -= qty; pos.costBasis -= basis; pos.takeProfitTaken = true; }
  else { delete book.positions[m]; if (cooldown) book.cooldowns[m] = now; }
}

async function processSnapshot(st, snap) {
  const now = Date.parse(snap.ts);
  const hoursLeft = snap.endsAt ? (Date.parse(snap.endsAt) - now) / 3.6e6 : Infinity;
  // Nouvelle saison : on archive le résultat de chaque portefeuille et on repart de 10 000 USDC, tout en USDC.
  if (snap.seasonId && st.seasonId !== snap.seasonId) {
    if (st.seasonId) st.history.push({ seasonId: st.seasonId, endedAt: snap.ts, books: Object.fromEntries(Object.values(st.books).map((b) => [b.id, { usdc: b.usdc, volume: b.volume, nSwaps: b.nSwaps }])) });
    st.seasonId = snap.seasonId;
    st.books = {};
    st.live0 = liveValueAt(snap.ts);
    log(`saison ${snap.seasonId} : portefeuilles remis à ${CAPITAL} USDC, vrai bot au départ ${st.live0?.value ?? "?"} USDC`);
  }
  // Tous les portefeuilles partent ensemble : une variante ajoutée en cours de saison attend la saison suivante.
  if (!Object.keys(st.books).length) for (const def of BOOKS) st.books[def.id] = newBook(def, snap.ts);

  const tokens = Object.fromEntries(Object.entries(snap.tokens).map(([m, a]) => [m, Object.fromEntries(snap.fields.map((f, i) => [f, a[i]]))]));
  const universe = snap.universe.filter((m) => tokens[m] && m !== SOL_MAINNET);
  const held = [...new Set(Object.values(st.books).flatMap((b) => Object.keys(b.positions)))];
  const ap = await audacePrices([...new Set([...held, ...universe.filter((m) => isLiquid(tokens[m], makeConfig()))])]);
  const px = (m) => ap[m];
  if (Object.keys(ap).length) appendFileSync(PRICES_FILE, JSON.stringify({ ts: new Date().toISOString(), snapTs: snap.ts, fields: ["audacefi", "marche"],
    prices: Object.fromEntries(Object.entries(ap).map(([m, p]) => [m, [p, tokens[m]?.priceUsd ?? null]])) }) + "\n");

  const lines = [];
  for (const def of BOOKS) {
    const book = st.books[def.id];
    if (!book) continue;
    const cfg = makeConfig(def.rules);
    const blog = (msg) => log(`[${def.id}] ${msg}`);
    const value = valueOf(book, px);
    const day = snap.ts.slice(0, 10);
    if (value !== null) updateDay(book, { value, day, seasonId: snap.seasonId });
    const dd = value !== null ? drawdownFromDayHighPct(book, value) : NaN;

    if (hoursLeft <= cfg.flattenHoursBeforeEnd) {
      for (const m of Object.keys(book.positions)) if (px(m)) sell(book, m, px(m), `fin de saison dans ${hoursLeft.toFixed(1)} h`, 1, now, blog);
    } else {
      if (value !== null && book.haltedDay !== day && dd <= -cfg.dailyHaltPct) { book.haltedDay = day; blog(`ARRÊT DU JOUR : ${dd.toFixed(2)} %`); }
      if (book.haltedDay === day) {
        for (const m of Object.keys(book.positions)) if (px(m)) sell(book, m, px(m), "arrêt journalier", 1, now, blog);
      } else {
        for (const m of Object.keys(book.positions)) {
          const p = px(m);
          if (!p) continue;
          const d = exitDecision(book.positions[m], p, now, cfg);
          if (d.kind !== "garde") sell(book, m, p, d.reason, d.fraction, now, blog);
        }
        // Entrées : mêmes conditions que le vrai bot (réveil, fin de saison, places, pause de 24 h, coffre).
        const skipWake = def.sleepSell && (snap.justWoke || Date.now() - (st.sleepAskedAt ?? 0) < cfg.noEntryAfterSleepMin * 60e3);
        const slots = cfg.maxPositions - Object.keys(book.positions).length;
        if (value !== null && !skipWake && hoursLeft > cfg.noEntryHoursBeforeEnd && slots > 0) {
          let pool = universe.filter((m) => !book.positions[m] && px(m) && now - (book.cooldowns[m] ?? 0) > cfg.reentryCooldownMin * 60e3)
            .map((m) => ({ mint: m, ...tokens[m] }));
          const gapOk = (m) => checkMarketGap(tokens[m].priceUsd, px(m), cfg, now).ok;
          if (def.random) {
            const r = rng(snap.ts + def.id);
            // Même moment que les signaux du bot, autre jeton : il n'achète que quand le filtre du bot trouve des
            // candidats, autant qu'il y en a, mais tirés au hasard parmi tous les jetons liquides.
            const nSignals = universe.filter((m) => isCandidate(tokens[m], cfg) && gapOk(m)).length;
            pool = pool.filter((c) => isLiquid(c, cfg) && gapOk(c.mint)).map((c) => ({ c, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.c).slice(0, nSignals);
          } else {
            pool = pool.filter((c) => isCandidate(c, cfg)).filter((c) => {
              const g = checkMarketGap(c.priceUsd, px(c.mint), cfg, now);
              if (!g.ok) blog(`${c.symbol} écarté : ${gapText(g.gap)}`);
              return g.ok;
            }).sort((a, b) => b.h1 - a.h1);
          }
          let k = 0;
          for (const c of pool) {
            if (k >= slots) break;
            const size = Math.floor(Math.min(value * cfg.positionPct, book.usdc - 1));
            if (size < 10) break;
            const p = px(c.mint);
            const cost = await costOf(c.mint, c.symbol);
            if (cfg.maxSwapCost && !(cost !== null && cost <= cfg.maxSwapCost)) { blog(`${c.symbol} écarté : coût ${cost === null ? "inconnu" : (cost * 100).toFixed(2) + " %"} par échange`); continue; }
            const vault = await vaultCanPay(c.mint, size, p);
            if (vault === null) continue;
            if (!vault) { book.cooldowns[c.mint] = now - (cfg.reentryCooldownMin - 360) * 60e3; continue; }
            book.usdc -= size;
            book.positions[c.mint] = { symbol: c.symbol, qty: (size * (1 - FEE)) / p, entry: p, peak: p, openedAt: now, costBasis: size, cost: cost ?? undefined };
            blog(`ENTRÉE ${c.symbol} pour ${size} USDC au prix ${p} (1 h ${c.h1} %, 6 h ${c.h6} %, 5 min ${c.m5} %, liquidité ${c.liquidityUsd} $)`);
            record(book, { side: "buy", token: c.symbol, mint: c.mint, priceUsd: p, usdc: size, cost: cost ?? undefined });
            k++;
          }
        }
      }
    }
    const v = valueOf(book, px);
    if (v !== null) lines.push(`${def.id} ${v.toFixed(0)}`);
  }
  log(`valeurs : ${lines.join(", ")}`);
}

// Vente avant la veille du Mac, pour les portefeuilles qui suivent cette règle (signal USR1 de outils/avant-veille.sh).
let busy = Promise.resolve();
async function sleepSell(st) {
  const books = BOOKS.filter((d) => d.sleepSell).map((d) => st.books[d.id]).filter(Boolean);
  const mints = [...new Set(books.flatMap((b) => Object.keys(b.positions)))];
  const ap = await audacePrices(mints);
  const now = Date.now();
  for (const b of books) for (const m of Object.keys(b.positions)) if (ap[m]) sell(b, m, ap[m], "mise en veille du Mac", 1, now, (msg) => log(`[${b.id}] ${msg}`), false);
  saveState(st);
}

function bilan(st) {
  const live = liveValueAt(null);
  const livePerf = st.live0 && live ? (live.value / st.live0.value - 1) * 100 : null;
  console.log(`Saison ${st.seasonId ?? "?"}, portefeuilles papier partis de ${CAPITAL} USDC le ${Object.values(st.books)[0]?.startedAt?.slice(0, 16) ?? "?"} UTC`);
  console.log(`Vrai bot sur la même période : ${livePerf === null ? "?" : (livePerf >= 0 ? "+" : "") + livePerf.toFixed(2) + " %"}`);
  console.log(`portefeuille                 valeur*   AudaceFI  à ${REAL_COST_TXT}  coût par jeton   au marché   échanges   positions ouvertes`);
  const start = Object.values(st.books)[0]?.startedAt ?? "";
  const snaps = loadMarket(join(J, "marche.jsonl"), start);
  const rows = readTrades(TRADES_FILE).filter((t) => t.ts >= start);
  let missing = 0;
  for (const d of BOOKS) {
    const b = st.books[d.id];
    if (!b) continue;
    const adv = marketAdvantage(snaps, rows.filter((t) => t.book === d.id).map((t) => ({ t: Date.parse(t.ts), mint: t.mint, side: t.side, priceUsd: t.priceUsd, usd: t.usdc })));
    missing += adv.missing;
    const v = b.usdc + Object.values(b.positions).reduce((s, p) => s + p.costBasis, 0);
    const r = (v / CAPITAL - 1) * 100;
    const rr = ((v - b.volume * (REAL_COST - FEE)) / CAPITAL - 1) * 100;
    const rt = ((v - ((b.realCost ?? b.volume * REAL_COST) - b.volume * FEE)) / CAPITAL - 1) * 100;
    const rm = rt - (adv.usd / CAPITAL) * 100;
    const f = (x) => ((x >= 0 ? "+" : "") + x.toFixed(2) + " %").padStart(9);
    console.log(`${d.label.padEnd(28)} ${v.toFixed(0).padStart(7)}  ${f(r)}  ${f(rr)}  ${f(rt).padStart(14)}   ${f(rm)}  ${String(b.nSwaps).padStart(8)}   ${Object.values(b.positions).map((p) => p.symbol).join(", ") || "-"}`);
  }
  console.log("* positions ouvertes comptées à leur prix d'achat");
  console.log(`au marché : coût par jeton, et ordres recalculés au prix du marché au lieu du prix AudaceFI, en retard${missing ? ` (${missing} ordre(s) sans prix de marché, laissés tels quels)` : ""}`);
}

const st = loadState();
if (st.version !== 2) { log("ancien état du fantôme (avant le 21/12) remplacé"); Object.assign(st, { version: 2, seasonId: null, lastSnapTs: null, books: {}, history: [] }); }
if (process.argv.includes("--bilan")) { bilan(st); process.exit(0); }

log(`Démarrage du fantôme (papier, aucun ordre) | portefeuilles : ${BOOKS.map((b) => `${b.id} = ${b.label}`).join(" ; ")} | règles de base ${JSON.stringify(makeConfig())}`);
process.on("SIGUSR1", () => {
  st.sleepAskedAt = Date.now();
  busy = busy.then(() => sleepSell(st)).catch((e) => log(`ERREUR vente avant veille : ${e.message}`))
    .finally(() => writeFileSync(DONE_FILE, new Date().toISOString()));
});
for (;;) {
  try {
    if (existsSync(SNAP_LAST)) {
      const snap = JSON.parse(readFileSync(SNAP_LAST, "utf8"));
      if (snap.ts !== st.lastSnapTs) {
        st.lastSnapTs = snap.ts;
        vaultCache.clear();
        busy = busy.then(() => processSnapshot(st, snap)).catch((e) => log(`ERREUR de cycle : ${e.message}`));
        await busy;
        saveState(st);
      }
    }
  } catch (e) { log(`ERREUR : ${e.message}`); }
  if (process.argv.includes("--once")) break;
  await sleep(20000);
}
