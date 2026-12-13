#!/usr/bin/env node
// Bot fantôme : les mêmes signaux et les mêmes règles que bot.mjs, sur un portefeuille papier.
// Il ne passe aucun ordre, ne lit aucune clé et ne touche pas au portefeuille réel.
// Différences voulues avec le bot réel :
//   - aucune limite d'échanges par jour (le bot réel s'arrête à 10, ventes comprises, engagement AudaceFI) ;
//   - coûts réels estimés à chaque échange (0,6 % par défaut au lieu des 0,1 % d'AudaceFI) ;
//   - prise de profit partielle (50 % à +12/+10/+8 % selon la durée), ajoutée le 10/12, sur les deux portefeuilles papier.
// Deux portefeuilles papier, mêmes signaux, mêmes prix, mêmes cycles :
//   - le témoin suit les règles du bot réel (2 positions de 15 %), il mesure le bot réel aux coûts réels ;
//   - le fantôme prend jusqu'à 4 positions de 7,5 % (même exposition totale), il mesure l'effet de la diversification.
//
//   node audacefi/fantome.mjs           en boucle (service audacefi-fantome sur le serveur)
//   node audacefi/fantome.mjs --once    un seul cycle
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, getState, getAllowlist, getBench } from "./lib/client.mjs";
import { makeMarket } from "./lib/market.mjs";
import { updateDay, drawdownFromDayHighPct, losingDayPause } from "./lib/discipline.mjs";

const num = (k, d) => Number(process.env[k] ?? d);
// Mêmes réglages que le bot réel (règles du 13/12 pour la saison 6), sauf la taille et le nombre de positions du fantôme.
const CONFIG = {
  cycleSec: num("BOT_CYCLE_SEC", 300),
  // Saison 6 : le fantôme teste la diversification à exposition égale (4 positions de 7,5 %) contre le témoin,
  // qui suit les règles du bot réel (2 positions de 15 %). En saison 5, 99 positions de 15 % avaient fini à -5,5 %,
  // surtout par des arrêts journaliers déclenchés par l'exposition plus forte.
  maxPositions: num("FANTOME_MAX_POSITIONS", 4),
  fantomePositionPct: num("FANTOME_POSITION_PCT", 0.075),
  controlMaxPositions: 2,
  takeProfitSchedule: [{ hours: 6, gain: 0.08 }, { hours: 1, gain: 0.10 }, { hours: 0, gain: 0.12 }],
  takeProfitFraction: 0.50,
  positionPct: num("BOT_POSITION_PCT", 0.15),
  stopLoss: num("BOT_STOP_LOSS", 0.05),
  trailStart: num("BOT_TRAIL_START", 0.06),
  trail: num("BOT_TRAIL", 0.04),
  breakevenAt: num("BOT_BREAKEVEN_AT", 0.04),

  timeStopHours: num("BOT_TIME_STOP_H", 12),
  timeStopMinGain: num("BOT_TIME_STOP_MIN_GAIN", 0.02),
  minLiquidityUsd: num("BOT_MIN_LIQ", 1000000),
  minVolumeH1Usd: num("BOT_MIN_VOL_H1", 25000),
  minChangeH1: num("BOT_MIN_H1", 2),
  minChangeH6: num("BOT_MIN_H6", 0),
  minChangeM5: num("BOT_MIN_M5", -1),
  reentryCooldownMin: num("BOT_COOLDOWN_MIN", 1440),
  noEntryHoursBeforeEnd: num("BOT_NO_ENTRY_H", 14),
  flattenHoursBeforeEnd: num("BOT_FLATTEN_H", 2),
  dailyHaltPct: num("BOT_DAILY_HALT_PCT", 1.5), // depuis le plus haut du jour, comme le bot réel
  losingDaysPause: 2,
  costPerSwap: num("FANTOME_COST", 0.006), // frais de pool + impact + MEV, frais AudaceFI compris
  startUsdc: num("FANTOME_CAPITAL", 10000),
  startDelaySec: num("FANTOME_DELAY_SEC", 150), // décalé du bot réel pour ne pas doubler les requêtes en même temps
};
if (!(CONFIG.costPerSwap >= 0 && CONFIG.costPerSwap < 1)) throw new Error("FANTOME_COST invalide");
CONFIG.breakevenLock = 1 / (1 - CONFIG.costPerSwap) ** 2 - 1;
const SOL_MAINNET = "So11111111111111111111111111111111111111112";
const ONCE = process.argv.includes("--once");

const J = join(ROOT, "journal");
mkdirSync(J, { recursive: true });
const STATE_FILE = join(J, "fantome-state.json");
const LOG_FILE = join(J, "fantome.log");
const TRADES_FILE = join(J, "fantome-trades.jsonl");
const BOT_LOG = join(J, "bot.log");

function log(msg) {
  const line = `${new Date().toISOString()} [FANT] ${msg}`;
  console.log(line);
  appendFileSync(LOG_FILE, line + "\n");
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { marketData, audacePrices } = makeMarket(log);

// Valeur du bot réel au même moment, lue dans son journal, pour comparer les deux sur la même période.
function liveValueNow() {
  try {
    const lines = readFileSync(BOT_LOG, "utf8").trim().split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(/^(\S+) \[LIVE\] valeur ([\d.]+) USDC/);
      if (m) return { at: m[1], value: Number(m[2]) };
    }
  } catch {}
  return null;
}

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {
      startedAt: new Date().toISOString(), live0: liveValueNow(), usdc: CONFIG.startUsdc,
      positions: {}, cooldowns: {}, day: null, dayStartValue: null, haltedDay: null, nSwaps: 0, costsPaid: 0,
    };
  }
}
function saveState(st) {
  writeFileSync(STATE_FILE + ".tmp", JSON.stringify(st, null, 2));
  renameSync(STATE_FILE + ".tmp", STATE_FILE);
}

function record(st, t, tradesFile) {
  st.nSwaps += 1;
  st.costsPaid += t.cost;
  appendFileSync(tradesFile, JSON.stringify({ ts: new Date().toISOString(), ...t }) + "\n");
}

async function cycle(st) {
  const [state, allowlist, config] = await Promise.all([getState("degen"), getAllowlist("degen"), getBench()]);
  const usdcMint = config.usdcMintMainnet;
  const season = state.season.active;
  if (!season) { log("pas de saison active"); return; }
  const now = Date.now();
  const hoursLeft = (Date.parse(season.endsAt) - now) / 3.6e6;

  const benchMints = new Set(config.mints.map((m) => m.mintMainnet));
  const universe = allowlist.tokens.filter((t) => t.eligible).map((t) => t.mint)
    .filter((m) => benchMints.has(m) && m !== usdcMint && m !== SOL_MAINNET);
  // Un seul instantané de signaux et de cotations pour les deux portefeuilles.
  const heldMints = [...new Set([...Object.keys(st.positions), ...Object.keys(st.control?.positions ?? {})])];
  const md = await marketData([...new Set([...universe, ...heldMints])]);
  const candidates = universe.filter(m => md[m]).map(m => ({ mint: m, ...md[m] }))
    .filter(c => c.liquidityUsd >= CONFIG.minLiquidityUsd && c.volumeH1 >= CONFIG.minVolumeH1Usd
      && c.h1 >= CONFIG.minChangeH1 && c.h6 >= CONFIG.minChangeH6 && c.m5 >= CONFIG.minChangeM5)
    .sort((a, b) => b.h1 - a.h1);
  const ap = await audacePrices([...new Set([...heldMints, ...candidates.map(c => c.mint)])]);
  const px = (m) => [ap[m], md[m]?.priceUsd].map(Number).find(p => Number.isFinite(p) && p > 0);
  const valueOf = book => {
    let value = book.usdc;
    for (const [mint, pos] of Object.entries(book.positions)) {
      if (!px(mint)) return null;
      value += pos.qty * px(mint);
    }
    return value;
  };
  if (!st.control && Object.keys(st.positions).length <= 2 && valueOf(st) !== null) {
    st.control = structuredClone(st);
    st.comparison = { start: new Date(now).toISOString(), initial: valueOf(st) };
    st.startedAt = st.comparison.start;
    st.live0 = null; // repris au premier relevé du bot réel après ce départ
    for (const id of ["phantom", "control"]) {
      st.comparison[id] = { value: valueOf(st), peak: valueOf(st), maxDrawdown: 0 };
    }
  }
  if (st.comparison && !st.live0) { const l = liveValueNow(); if (l && l.at >= st.comparison.start) st.live0 = l; }
  const snapshot = { now, hoursLeft, candidates, px, valueOf, seasonId: season.id };
  const measure = () => {
    if (!st.control || [st, st.control].some(book => valueOf(book) === null)) return;
    for (const [id, book] of [["phantom", st], ["control", st.control]]) {
      const stats = st.comparison[id];
      stats.value = valueOf(book);
      stats.peak = Math.max(stats.peak, stats.value);
      stats.maxDrawdown = Math.max(stats.maxDrawdown, 1 - stats.value / stats.peak);
    }
    st.comparison.asOf = new Date(now).toISOString();
  };
  measure();
  processBook(st, snapshot, CONFIG.maxPositions, CONFIG.fantomePositionPct, log, TRADES_FILE);
  if (st.control) {
    processBook(st.control, snapshot, CONFIG.controlMaxPositions, CONFIG.positionPct, message => appendFileSync(join(J, "temoin.log"),
      new Date(now).toISOString() + " " + message + "\n"), join(J, "temoin-trades.jsonl"));
    measure();
  }
}

function processBook(st, { now, hoursLeft, candidates, px, valueOf, seasonId }, limit, positionPct, log, tradesFile) {
  const held = Object.keys(st.positions);
  const value = valueOf(st);
  if (value === null) log("valorisation incomplète : " + held.filter(m => !px(m)).map(m => st.positions[m].symbol).join(", "));
  const day = new Date(now).toISOString().slice(0, 10);
  if (value !== null && st.day !== day) st.swapsDay = 0;
  if (value !== null) updateDay(st, { value, day, seasonId });
  const dayPnlPct = (value / st.dayStartValue - 1) * 100;
  const ddDayPct = value !== null ? drawdownFromDayHighPct(st, value) : NaN;
  const perf = (value / CONFIG.startUsdc - 1) * 100;
  const live = liveValueNow();
  const livePerf = live && st.live0 ? (live.value / st.live0.value - 1) * 100 : null;
  if (value !== null) log(`valeur ${value.toFixed(2)} USDC (${perf >= 0 ? "+" : ""}${perf.toFixed(2)} % depuis le départ, bot réel ${livePerf === null ? "?" : (livePerf >= 0 ? "+" : "") + livePerf.toFixed(2) + " %"} sur la même période) | jour ${dayPnlPct.toFixed(2)} % (depuis le plus haut ${ddDayPct.toFixed(2)} %) | échanges aujourd'hui ${st.swapsDay ?? 0}, total ${st.nSwaps} | coûts payés ${st.costsPaid.toFixed(2)} USDC | fin dans ${hoursLeft.toFixed(1)} h`);

  const sell = (m, reason, fraction = 1) => {
    const pos = st.positions[m];
    const p = px(m);
    if (!p) { log(`  pas de prix pour ${pos.symbol}, vente reportée`); return; }
    const qtySold = pos.qty * fraction;
    const basisSold = pos.costBasis * fraction;
    const gross = qtySold * p;
    const cost = gross * CONFIG.costPerSwap;
    st.usdc += gross - cost;
    const pnl = gross - cost - basisSold;
    log(`SORTIE ${pos.symbol} : ${reason} | reçu ${(gross - cost).toFixed(2)} USDC, résultat du trade ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} USDC`);
    record(st, { side: "sell", token: pos.symbol, mint: m, priceUsd: p, usdc: gross - cost, cost, pnl, reason, qtySold, basisSold, fraction }, tradesFile);
    st.swapsDay = (st.swapsDay ?? 0) + 1;
    if (fraction < 1) {
      pos.qty -= qtySold;
      pos.costBasis -= basisSold;
      pos.takeProfitTaken = true;
    } else {
      delete st.positions[m];
      st.cooldowns[m] = now;
    }
  };

  if (hoursLeft <= CONFIG.flattenHoursBeforeEnd) {
    for (const m of held) sell(m, `fin de saison dans ${hoursLeft.toFixed(1)} h`);
    return;
  }
  if (value !== null && st.haltedDay !== day && ddDayPct <= -CONFIG.dailyHaltPct) { st.haltedDay = day; log(`ARRÊT DU JOUR : ${ddDayPct.toFixed(2)} % depuis le plus haut du jour`); }
  if (st.haltedDay === day) { for (const m of held) sell(m, "arrêt journalier"); return; }

  for (const m of held) {
    const pos = st.positions[m];
    const p = px(m);
    if (!p) { log(`  pas de prix pour ${pos.symbol}, position gardée`); continue; }
    pos.peak = Math.max(pos.peak, p);
    const gain = p / pos.entry - 1;
    const best = pos.peak / pos.entry - 1;
    const fromPeak = p / pos.peak - 1;
    const hours = (now - pos.openedAt) / 3.6e6;
    const target = CONFIG.takeProfitSchedule.find(tier => hours >= tier.hours)?.gain;
    if (gain <= -CONFIG.stopLoss) sell(m, `stop de perte (${(gain * 100).toFixed(1)} %)`);
    else if (best >= CONFIG.trailStart && fromPeak <= -CONFIG.trail) sell(m, `stop suiveur (${(fromPeak * 100).toFixed(1)} % depuis le plus haut, gain ${(gain * 100).toFixed(1)} %)`);
    else if (best >= CONFIG.breakevenAt && gain <= CONFIG.breakevenLock) sell(m, `stop au prix d'entrée (plus haut ${(best * 100).toFixed(1)} %, gain ${(gain * 100).toFixed(1)} %)`);
    else if (hours >= CONFIG.timeStopHours && gain < CONFIG.timeStopMinGain) sell(m, `sortie par le temps (${hours.toFixed(1)} h, gain ${(gain * 100).toFixed(1)} %)`);
    else if (!pos.takeProfitTaken && p >= pos.entry * (1 + target)) {
      sell(m, `prise de profit partielle (${CONFIG.takeProfitFraction * 100} % vendus, seuil +${Math.round(target * 100)} % après ${hours.toFixed(1)} h, gain du cours ${(gain * 100).toFixed(1)} %)`, CONFIG.takeProfitFraction);
    }
    else log(`  garde ${pos.symbol} : ${(gain * 100).toFixed(1)} % depuis l'entrée, ${(fromPeak * 100).toFixed(1)} % depuis le plus haut`);
  }

  if (hoursLeft <= CONFIG.noEntryHoursBeforeEnd) { log("  plus d'entrée (fin de saison proche)"); return; }
  if (value === null) return;
  if (losingDayPause(st, day, seasonId, CONFIG.losingDaysPause)) { log("  pause du jour : deux jours perdants de suite, aucune entrée"); return; }
  const slots = limit - Object.keys(st.positions).length;
  if (slots <= 0) return;
  const entries = candidates.filter(c => !st.positions[c.mint] && px(c.mint)
    && now - (st.cooldowns[c.mint] ?? 0) > CONFIG.reentryCooldownMin * 60e3).slice(0, slots);
  if (!entries.length) { log("  candidats : aucun"); return; }
  for (const c of entries) {
    const size = Math.floor(Math.min(value * positionPct, st.usdc - 1)); // comme le bot réel : valeur du début de cycle
    if (size < 10) { log("  pas assez d'USDC pour entrer"); break; }
    const p = px(c.mint);
    const cost = size * CONFIG.costPerSwap;
    const qty = (size - cost) / p;
    st.usdc -= size;
    st.positions[c.mint] = { symbol: c.symbol, qty, entry: p, peak: p, openedAt: now, costBasis: size };
    st.swapsDay = (st.swapsDay ?? 0) + 1;
    log(`ENTRÉE ${c.symbol} pour ${size} USDC au prix ${p} (1 h ${c.h1} %, 6 h ${c.h6} %, 5 min ${c.m5} %, liquidité ${Math.round(c.liquidityUsd)} $)`);
    record(st, { side: "buy", token: c.symbol, mint: c.mint, priceUsd: p, usdc: size, cost }, tradesFile);
  }
}

const st = loadState();
log(`Démarrage du fantôme (portefeuille papier, aucun ordre) | ${JSON.stringify(CONFIG)} | départ ${st.startedAt}, bot réel au départ ${st.live0 ? st.live0.value + " USDC" : "?"}`);
if (!ONCE && CONFIG.startDelaySec > 0) await sleep(CONFIG.startDelaySec * 1000);
for (;;) {
  try { await cycle(st); }
  catch (e) { log(`ERREUR de cycle : ${e.message}`); }
  saveState(st);
  if (ONCE) break;
  await sleep(CONFIG.cycleSec * 1000);
}
