#!/usr/bin/env node
// Bot fantôme : les mêmes signaux et les mêmes règles que bot.mjs, sur un portefeuille papier.
// Il ne passe aucun ordre, ne lit aucune clé et ne touche pas au portefeuille réel.
// Différences voulues avec le bot réel :
//   - aucune limite d'échanges par jour (le bot réel s'arrête à 10, ventes comprises, engagement AudaceFI) ;
//   - aucune limite de positions (depuis le 10/12) : il prend tous les signaux qui passent le filtre, tant qu'il reste de l'USDC ;
//   - coûts réels estimés à chaque échange (0,6 % par défaut au lieu des 0,1 % d'AudaceFI).
// But : savoir si la limite de 10 échanges coûte des gains une fois les vrais frais payés.
//
//   node audacefi/fantome.mjs           en boucle (service audacefi-fantome sur le serveur)
//   node audacefi/fantome.mjs --once    un seul cycle
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, getState, getAllowlist, getBench } from "./lib/client.mjs";
import { makeMarket } from "./lib/market.mjs";

const num = (k, d) => Number(process.env[k] ?? d);
// Mêmes réglages que le bot réel depuis le redémarrage du 09/12 vers 12:47 UTC.
const CONFIG = {
  cycleSec: num("BOT_CYCLE_SEC", 300),
  maxPositions: num("FANTOME_MAX_POSITIONS", 99), // pas de limite : il prend tous les bons signaux tant qu'il reste de l'USDC (15 % chacun)
  positionPct: num("BOT_POSITION_PCT", 0.15),
  stopLoss: num("BOT_STOP_LOSS", 0.05),
  trailStart: num("BOT_TRAIL_START", 0.06),
  trail: num("BOT_TRAIL", 0.04),
  breakevenAt: num("BOT_BREAKEVEN_AT", 0.04),
  breakevenLock: num("BOT_BREAKEVEN_LOCK", 0.003),
  timeStopHours: num("BOT_TIME_STOP_H", 12),
  timeStopMinGain: num("BOT_TIME_STOP_MIN_GAIN", 0.02),
  minLiquidityUsd: num("BOT_MIN_LIQ", 1000000),
  minVolumeH1Usd: num("BOT_MIN_VOL_H1", 25000),
  minChangeH1: num("BOT_MIN_H1", 2),
  minChangeH6: num("BOT_MIN_H6", 0),
  minChangeM5: num("BOT_MIN_M5", -1),
  reentryCooldownMin: num("BOT_COOLDOWN_MIN", 120),
  noEntryHoursBeforeEnd: num("BOT_NO_ENTRY_H", 14),
  flattenHoursBeforeEnd: num("BOT_FLATTEN_H", 2),
  maxDailyLossPct: num("BOT_MAX_DAILY_LOSS", 2),
  costPerSwap: num("FANTOME_COST", 0.006), // frais de pool + impact + MEV, frais AudaceFI compris
  startUsdc: num("FANTOME_CAPITAL", 10000),
  startDelaySec: num("FANTOME_DELAY_SEC", 150), // décalé du bot réel pour ne pas doubler les requêtes en même temps
};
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
  catch {
    return {
      startedAt: new Date().toISOString(), live0: liveValueNow(), usdc: CONFIG.startUsdc,
      positions: {}, cooldowns: {}, day: null, dayStartValue: null, haltedDay: null, nSwaps: 0, costsPaid: 0,
    };
  }
}
const saveState = (s) => writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

function record(st, t) {
  st.nSwaps += 1;
  st.costsPaid += t.cost;
  appendFileSync(TRADES_FILE, JSON.stringify({ ts: new Date().toISOString(), ...t }) + "\n");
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
  const held = Object.keys(st.positions);
  const md = await marketData([...new Set([...universe, ...held])]);
  const ap = await audacePrices(held);
  const px = (m) => ap[m] ?? md[m]?.priceUsd;

  const positionsValue = held.reduce((s, m) => s + (px(m) ? st.positions[m].qty * px(m) : 0), 0);
  const value = st.usdc + positionsValue;
  const day = new Date().toISOString().slice(0, 10);
  if (st.day !== day) { st.day = day; st.dayStartValue = value; st.swapsDay = 0; }
  const dayPnlPct = (value / st.dayStartValue - 1) * 100;
  const perf = (value / CONFIG.startUsdc - 1) * 100;
  const live = liveValueNow();
  const livePerf = live && st.live0 ? (live.value / st.live0.value - 1) * 100 : null;
  log(`valeur ${value.toFixed(2)} USDC (${perf >= 0 ? "+" : ""}${perf.toFixed(2)} % depuis le départ, bot réel ${livePerf === null ? "?" : (livePerf >= 0 ? "+" : "") + livePerf.toFixed(2) + " %"} sur la même période) | jour ${dayPnlPct.toFixed(2)} % | échanges aujourd'hui ${st.swapsDay ?? 0}, total ${st.nSwaps} | coûts payés ${st.costsPaid.toFixed(2)} USDC | fin dans ${hoursLeft.toFixed(1)} h`);

  const sell = (m, reason) => {
    const pos = st.positions[m];
    const p = px(m);
    if (!p) { log(`  pas de prix pour ${pos.symbol}, vente reportée`); return; }
    const gross = pos.qty * p;
    const cost = gross * CONFIG.costPerSwap;
    st.usdc += gross - cost;
    const pnl = gross - cost - pos.costBasis;
    log(`SORTIE ${pos.symbol} : ${reason} | reçu ${(gross - cost).toFixed(2)} USDC, résultat du trade ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} USDC`);
    record(st, { side: "sell", token: pos.symbol, mint: m, priceUsd: p, usdc: gross - cost, cost, pnl, reason });
    st.swapsDay = (st.swapsDay ?? 0) + 1;
    delete st.positions[m];
    st.cooldowns[m] = now;
  };

  if (hoursLeft <= CONFIG.flattenHoursBeforeEnd) {
    for (const m of held) sell(m, `fin de saison dans ${hoursLeft.toFixed(1)} h`);
    return;
  }
  if (st.haltedDay !== day && dayPnlPct <= -CONFIG.maxDailyLossPct) { st.haltedDay = day; log(`ARRÊT DU JOUR : ${dayPnlPct.toFixed(2)} %`); }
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
    if (gain <= -CONFIG.stopLoss) sell(m, `stop de perte (${(gain * 100).toFixed(1)} %)`);
    else if (best >= CONFIG.trailStart && fromPeak <= -CONFIG.trail) sell(m, `stop suiveur (${(fromPeak * 100).toFixed(1)} % depuis le plus haut, gain ${(gain * 100).toFixed(1)} %)`);
    else if (best >= CONFIG.breakevenAt && gain <= CONFIG.breakevenLock) sell(m, `stop au prix d'entrée (plus haut ${(best * 100).toFixed(1)} %, gain ${(gain * 100).toFixed(1)} %)`);
    else if (hours >= CONFIG.timeStopHours && gain < CONFIG.timeStopMinGain) sell(m, `sortie par le temps (${hours.toFixed(1)} h, gain ${(gain * 100).toFixed(1)} %)`);
    else log(`  garde ${pos.symbol} : ${(gain * 100).toFixed(1)} % depuis l'entrée, ${(fromPeak * 100).toFixed(1)} % depuis le plus haut`);
  }

  if (hoursLeft <= CONFIG.noEntryHoursBeforeEnd) { log("  plus d'entrée (fin de saison proche)"); return; }
  const slots = CONFIG.maxPositions - Object.keys(st.positions).length;
  if (slots <= 0) return;
  const candidates = universe
    .filter((m) => !st.positions[m] && md[m])
    .filter((m) => now - (st.cooldowns[m] ?? 0) > CONFIG.reentryCooldownMin * 60e3)
    .map((m) => ({ mint: m, ...md[m] }))
    .filter((c) => c.liquidityUsd >= CONFIG.minLiquidityUsd && c.volumeH1 >= CONFIG.minVolumeH1Usd
      && c.h1 >= CONFIG.minChangeH1 && c.h6 >= CONFIG.minChangeH6 && c.m5 >= CONFIG.minChangeM5)
    .sort((a, b) => b.h1 - a.h1)
    .slice(0, slots);
  if (!candidates.length) { log("  candidats : aucun"); return; }
  // Entrée au prix AudaceFI du moment (celui auquel le bot réel est servi), repli sur le marché.
  const entryPx = await audacePrices(candidates.map((c) => c.mint));
  for (const c of candidates) {
    const size = Math.floor(Math.min(value * CONFIG.positionPct, st.usdc - 1)); // comme le bot réel : valeur du début de cycle
    if (size < 10) { log("  pas assez d'USDC pour entrer"); break; }
    const p = entryPx[c.mint] ?? c.priceUsd;
    const cost = size * CONFIG.costPerSwap;
    const qty = (size - cost) / p;
    st.usdc -= size;
    st.positions[c.mint] = { symbol: c.symbol, qty, entry: p, peak: p, openedAt: now, costBasis: size };
    st.swapsDay = (st.swapsDay ?? 0) + 1;
    log(`ENTRÉE ${c.symbol} pour ${size} USDC au prix ${p} (1 h ${c.h1} %, 6 h ${c.h6} %, 5 min ${c.m5} %, liquidité ${Math.round(c.liquidityUsd)} $)`);
    record(st, { side: "buy", token: c.symbol, mint: c.mint, priceUsd: p, usdc: size, cost });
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
