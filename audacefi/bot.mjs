#!/usr/bin/env node
// Bot momentum à risque serré pour la saison AudaceFI (catégorie degen, devnet).
//
//   node audacefi/bot.mjs                     simulation en boucle (aucun ordre)
//   node audacefi/bot.mjs --once              un seul cycle en simulation
//   node audacefi/bot.mjs --once --universe bench   idem, sur tous les jetons du banc (test avant le gel de la liste)
//   node audacefi/bot.mjs --live              trading réel sur le devnet, en boucle
//
// Règles (modifiables par variables d'environnement, voir CONFIG) :
//   entrée   : jeton éligible, liquidité et volume suffisants, hausse sur 1 h et 6 h, pas de chute sur 5 min ;
//              on prend les plus fortes hausses sur 1 h, 2 positions au plus, 15 % du portefeuille chacune.
//   sortie   : stop à -5 % du prix d'entrée, stop suiveur à -4 % du plus haut dès +6 %,
//              sortie par le temps si la position n'a pas pris +2 % après 12 h (ajoutée le 08/12/2026).
//   journée  : arrêt et tout en USDC à -3 % depuis le plus haut du jour UTC (16/12), rachat d'un jeton après 24 h (13/12/2026).
//   saison   : plus d'entrée 14 h avant la fin, tout revendu 2 h avant la fin (la photo finale exige 100 % USDC).
//   plancher : si l'exposition moyenne reste sous 3 % à J-1, une position SOL de 15 % (une place) jusqu'à la sortie finale.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { PublicKey } from "@solana/web3.js";
import { ROOT, READ_TIMEOUT_MS, POST_TIMEOUT_MS, api } from "./lib/client.mjs";
import { TOKEN_PROGRAM_ID, deriveAta, deriveBenchPdas } from "./lib/bench.mjs";
import { conn, loadContext, executeSwap, tradesToday, SwapRefused, SwapUncertain, SwapCancelled, JOURNAL } from "./lib/execute.mjs";
import { readTrades } from "./lib/trades.mjs";
import { updateDay, drawdownFromDayHighPct, losingDayPause } from "./lib/discipline.mjs";
import { makeConfig, isCandidate, exitDecision, gapFilterOn, checkMarketGap, gapText } from "./lib/regles.mjs";

const CONFIG = makeConfig();
const SOL_MAINNET = "So11111111111111111111111111111111111111112";

const args = process.argv.slice(2);
const LIVE = args.includes("--live");
const ONCE = args.includes("--once");
const BENCH_UNIVERSE = !LIVE && args.includes("--universe") && args[args.indexOf("--universe") + 1] === "bench";

const STATE_FILE = join(ROOT, "journal", LIVE ? "bot-state.json" : "bot-state-simulation.json");
const LOG_FILE = join(ROOT, "journal", "bot.log");
mkdirSync(join(ROOT, "journal"), { recursive: true });

function log(msg) {
  const line = `${new Date().toISOString()} ${LIVE ? "[LIVE]" : "[SIMU]"} ${msg}`;
  console.log(line);
  appendFileSync(LOG_FILE, line + "\n");
}
// Alerte (18/12) : ligne ALERTE dans le journal, copie dans journal/alertes.log et notification macOS si possible.
function alert(msg) {
  log(`ALERTE ${msg}`);
  try { appendFileSync(join(ROOT, "journal", "alertes.log"), `${new Date().toISOString()} ${msg}\n`); } catch {}
  if (process.platform === "darwin") execFile("osascript", ["-e", `display notification ${JSON.stringify(msg.slice(0, 200))} with title "Bot AudaceFI"`], () => {});
}

// État : écrit dans un fichier temporaire puis renommé (pas de fichier à moitié écrit), avec une copie de la
// version précédente. Si le fichier est illisible, on reprend la copie (18/12, revue de Jonathan : un état perdu
// faisait repartir le prix d'entrée du prix du moment, une position à -10 % affichait 0 % et n'était pas vendue).
const emptyState = () => ({ positions: {}, cooldowns: {}, day: null, dayStartValue: null, haltedDay: null, exposure: { sum: 0, n: 0 } });
function loadState() {
  for (const f of [STATE_FILE, STATE_FILE + ".bak"]) {
    if (!existsSync(f)) continue;
    try { const s = JSON.parse(readFileSync(f, "utf8")); if (f !== STATE_FILE) alert(`état illisible, repris de la copie ${f}`); return s; }
    catch (e) { log(`état illisible (${f}) : ${e.message}`); }
  }
  if (existsSync(STATE_FILE)) alert("état et copie illisibles : positions reconstruites depuis le journal des ordres");
  return emptyState();
}
function saveState(s) {
  const tmp = STATE_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  if (existsSync(STATE_FILE)) copyFileSync(STATE_FILE, STATE_FILE + ".bak");
  renameSync(tmp, STATE_FILE);
}

// Instantané du marché à chaque cycle (21/12, revue) : une ligne par cycle dans journal/marche.jsonl pour les
// analyses (signaux pris et manqués), et le dernier dans journal/marche-dernier.json pour le fantôme.
const SNAP_FILE = join(ROOT, "journal", LIVE ? "marche.jsonl" : "marche-simulation.jsonl");
const SNAP_LAST = join(ROOT, "journal", LIVE ? "marche-dernier.json" : "marche-dernier-simulation.json");
function writeSnapshot({ ts, seasonId, endsAt, justWoke, universe, md }) {
  try {
    const tokens = {};
    for (const [m, d] of Object.entries(md)) tokens[m] = [d.symbol?.trim(), d.priceUsd, Math.round(d.liquidityUsd), Math.round(d.volumeH1), d.m5, d.h1, d.h6];
    const snap = { ts, seasonId, endsAt, justWoke, source: marketSource, fields: ["symbol", "priceUsd", "liquidityUsd", "volumeH1", "m5", "h1", "h6"], universe, tokens };
    appendFileSync(SNAP_FILE, JSON.stringify(snap) + "\n");
    writeFileSync(SNAP_LAST + ".tmp", JSON.stringify(snap));
    renameSync(SNAP_LAST + ".tmp", SNAP_LAST);
  } catch (e) { log(`instantané du marché non écrit : ${e.message}`); }
}

// Position détenue sans fiche dans l'état (état perdu, ordre à l'issue inconnue) : prix d'entrée et heure repris du
// dernier achat du journal, même non confirmé. Sans achat connu, le prix du moment, et les achats sont bloqués.
// Journal illisible (29/12) : fiche provisoire au prix du moment (les stops marchent, les achats sont bloqués), refaite à
// chaque cycle (prev) jusqu'à ce que le journal soit de nouveau lisible.
function adoptPosition(m, p, symbol, fromAudace, prev) {
  let rows;
  try { rows = readTrades(JOURNAL); }
  catch (e) {
    alert(`${symbol} : prix d'entrée inconnu, ${e.message}. Fiche provisoire, nouvel essai au prochain cycle`);
    return prev ?? { entry: p, peak: p, openedAt: Date.now(), symbol, adopted: true, entrySource: fromAudace ? "audacefi" : "marche", entryUnknown: true, entryProvisional: true };
  }
  const buy = rows.filter((t) => t.side === "buy" && t.tokenMainnet === m && t.priceUsd && t.status !== "aborted" && t.status !== "refused").pop();
  if (buy && Date.now() - Date.parse(buy.ts) < 72 * 3.6e6) {
    log(`  ${symbol} : position sans fiche, prix d'entrée repris du journal (${buy.priceUsd}, ${buy.ts.slice(0, 16)}), plus haut inconnu`);
    return { entry: buy.priceUsd, peak: Math.max(buy.priceUsd, p, prev?.peak ?? 0), openedAt: Date.parse(buy.ts), symbol: buy.token?.trim() || symbol, adopted: true, entrySource: "journal", peakUnknown: true, ...(prev?.takeProfitTaken ? { takeProfitTaken: true } : {}) };
  }
  if (prev) return { ...prev, entryProvisional: undefined };
  alert(`${symbol} détenu sans achat connu : prix d'entrée pris au prix du moment ${p}, achats bloqués tant que la position est ouverte`);
  return { entry: p, peak: p, openedAt: Date.now(), symbol, adopted: true, entrySource: fromAudace ? "audacefi" : "marche", entryUnknown: true };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- données de marché (mainnet) ----------
// DexScreener d'abord ; s'il refuse (le serveur Scaleway reçoit un 403), GeckoTerminal pendant 30 min, puis nouvel
// essai (24/12 : avant, une seule coupure faisait changer de source jusqu'au redémarrage).
const DEX_RETRY_MIN = 30;
let dexBlockedUntil = process.env.BOT_MARKET === "gecko" ? Infinity : 0;
let marketSource = "dexscreener"; // source du dernier téléchargement réussi, notée dans l'instantané
async function marketData(mints) {
  if (Date.now() >= dexBlockedUntil) {
    try { const d = await marketDataDex(mints); marketSource = "dexscreener"; return d; }
    catch (e) { dexBlockedUntil = Date.now() + DEX_RETRY_MIN * 60e3; log(`DexScreener indisponible (${e.message}), GeckoTerminal pendant ${DEX_RETRY_MIN} min`); }
  }
  const d = await marketDataGecko(mints);
  marketSource = "gecko";
  return d;
}

async function marketDataGecko(mints) {
  const out = {};
  for (let i = 0; i < mints.length; i += 30) {
    if (i > 0) await sleep(6000); // limite publique de GeckoTerminal, on reste bien en dessous
    const chunk = mints.slice(i, i + 30);
    const url = `https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/${chunk.join(",")}?include=top_pools`;
    let res;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
      if (res.status !== 429) break;
      await sleep(20000 * (attempt + 1)); // trop de requêtes : on attend et on réessaie
    }
    if (!res.ok) throw new Error(`GeckoTerminal HTTP ${res.status}`);
    const j = await res.json();
    const pools = Object.fromEntries((j.included ?? []).filter((p) => p.type === "pool").map((p) => [p.id, p]));
    for (const t of j.data ?? []) {
      const a = t.attributes.address;
      if (!chunk.includes(a)) continue;
      // Variations : la plus grosse pool dont le jeton est la base (sinon les variations seraient celles d'un autre jeton).
      const own = (t.relationships?.top_pools?.data ?? []).map((r) => pools[r.id])
        .filter((p) => p && p.relationships.base_token.data.id === `solana_${a}`)
        .sort((x, y) => Number(y.attributes.reserve_in_usd) - Number(x.attributes.reserve_in_usd))[0];
      const chg = own?.attributes.price_change_percentage ?? {};
      out[a] = {
        symbol: t.attributes.symbol,
        priceUsd: Number(t.attributes.price_usd),
        liquidityUsd: own ? Number(own.attributes.reserve_in_usd) : 0,
        volumeH1: own ? Number(own.attributes.volume_usd?.h1 ?? 0) : 0,
        // Variation absente = NaN (21/12, revue) : elle ne passe plus les filtres comme si elle valait 0.
        m5: Number(chg.m5 ?? NaN),
        h1: Number(chg.h1 ?? NaN),
        h6: Number(chg.h6 ?? NaN),
      };
    }
  }
  return out;
}

async function marketDataDex(mints) {
  const out = {};
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const res = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${chunk.join(",")}`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}`);
    for (const p of await res.json()) {
      const a = p.baseToken?.address;
      if (!chunk.includes(a)) continue;
      if (!out[a] || (p.liquidity?.usd ?? 0) > (out[a].liquidityUsd ?? 0)) {
        out[a] = {
          symbol: p.baseToken.symbol,
          priceUsd: Number(p.priceUsd),
          liquidityUsd: p.liquidity?.usd ?? 0,
          volumeH1: p.volume?.h1 ?? 0,
          m5: p.priceChange?.m5 ?? NaN,
          h1: p.priceChange?.h1 ?? NaN,
          h6: p.priceChange?.h6 ?? NaN,
        };
      }
    }
  }
  return out;
}

// ---------- soldes réels sur le devnet ----------
// ---------- prix AudaceFI (ceux des exécutions et du classement) ----------
async function audacePrices(mints) {
  if (!mints.length) return {};
  try {
    const r = await api(`/v1/market/prices?mints=${mints.join(",")}`);
    const out = {};
    for (const [m, p] of Object.entries(r.prices ?? {})) if (p.status === "priced" && p.priceUsd > 0) out[m] = p.priceUsd;
    return out;
  } catch (e) { log(`  prix AudaceFI indisponibles (${e.message}), repli sur le marché`); return {}; }
}

// Positions ouvertes avant le correctif du 08/12 : leur prix d'entrée venait de GeckoTerminal.
// On le remplace par le prix réellement payé (dernier achat confirmé du journal) et on repart
// du prix AudaceFI courant pour le plus haut.
function rebaseEntries(st, held, ap) {
  let trades = null;
  for (const m of held) {
    const pos = st.positions[m];
    if (!pos || pos.entrySource === "audacefi") continue;
    trades ??= (() => { try { return readTrades(JOURNAL); } catch (e) { log(`  prix d'entrée non recalés : ${e.message}`); return []; } })();
    const buy = trades.filter((t) => t.status === "confirmed" && t.side === "buy" && t.tokenMainnet === m).pop();
    if (!buy?.priceUsd) continue;
    const old = pos.entry;
    pos.entry = buy.priceUsd;
    pos.peak = Math.max(buy.priceUsd, ap[m] ?? 0);
    pos.entrySource = "audacefi";
    log(`  ${pos.symbol} : prix d'entrée recalé sur le prix payé ${buy.priceUsd} (au lieu de ${old} vu sur le marché)`);
  }
}

async function holdings(ctx) {
  const devToMain = Object.fromEntries(ctx.config.mints.map((m) => [m.mintDevnet, m]));
  const res = await conn.getParsedTokenAccountsByOwner(ctx.player, { programId: TOKEN_PROGRAM_ID });
  const h = {};
  for (const { account } of res.value) {
    const info = account.data.parsed.info;
    const m = devToMain[info.mint];
    if (!m) continue;
    const raw = BigInt(info.tokenAmount.amount);
    if (raw > 0n) h[m.mintMainnet] = { raw, amount: Number(info.tokenAmount.uiAmountString), decimals: m.decimals };
  }
  return h;
}

async function cycle(st) {
  const ctx = await loadContext();
  const { state, allowlist, config, reg } = ctx;
  const usdc = config.usdcMintMainnet;
  const season = state.season.active;
  const now = Date.now();
  // Réveil après un sommeil du Mac (17/12) : les cycles normaux sont espacés de 5 min. Un écart plus long veut dire que
  // le Mac dormait, ou qu'il fait un réveil de nuit (Power Nap, toutes les ~15 min capot fermé). Dans ce cas le bot
  // surveille et vend, mais n'achète pas : il n'achète que si le cycle d'avant était lui aussi éveillé.
  const gapMin = st.lastCycleAt ? (now - st.lastCycleAt) / 60e3 : 0;
  const justWoke = gapMin > (2 * CONFIG.cycleSec) / 60;
  st.lastCycleAt = now;

  if (LIVE && !season) {
    log(`Pas de saison active, en attente (début ${state.season.upcoming?.startsAt ?? "?"}).`);
    return;
  }
  // Nouvelle saison : remise à zéro de ce qui ne vaut que pour une saison (arrêt du jour, exposition moyenne).
  if (season && st.seasonId !== season.id) {
    if (st.seasonId) log(`nouvelle saison ${season.id} : arrêt du jour et exposition moyenne remis à zéro`);
    st.seasonId = season.id; st.haltedDay = null; st.haltedAtPct = null; st.exposure = { sum: 0, n: 0 };
  }
  const endsAt = season ? Date.parse(season.endsAt) : Date.parse(state.season.upcoming?.endsAt ?? 0);
  const hoursLeft = (endsAt - now) / 3.6e6;

  // Univers : jetons éligibles de la liste gelée (ou tout le banc en test), avec un jumeau devnet.
  const benchMints = new Set(config.mints.map((m) => m.mintMainnet));
  const universe = (BENCH_UNIVERSE
    ? config.mints.map((m) => m.mintMainnet)
    : allowlist.tokens.filter((t) => t.eligible).map((t) => t.mint)
  ).filter((m) => benchMints.has(m) && m !== usdc && m !== SOL_MAINNET);

  const bal = await holdings(ctx);
  const held = Object.keys(bal).filter((m) => m !== usdc);
  // Prix des positions d'abord : ceux d'AudaceFI (Jupiter), qui servent aux exécutions et au classement.
  // Une panne de GeckoTerminal ne doit plus empêcher les stops (18/12) : sans données de marché, le bot
  // surveille ses positions avec les prix AudaceFI et n'achète rien.
  // 21/12 (revue) : les stops n'attendent plus le téléchargement de tout l'univers (jusqu'à plusieurs minutes quand
  // GeckoTerminal limite les requêtes). Seules les positions sans prix AudaceFI demandent le marché avant les stops.
  const ap = await audacePrices(held);
  let md = {};
  const noAp = held.filter((m) => !ap[m]);
  if (noAp.length) { try { md = await marketData(noAp); } catch (e) { log(`prix de marché indisponibles pour ${noAp.length} position(s) (${e.message})`); } }
  const px = (m) => [ap[m], md[m]?.priceUsd].map(Number).find(p => Number.isFinite(p) && p > 0);
  const sym = (m) => md[m]?.symbol ?? st.positions[m]?.symbol ?? m.slice(0, 6);
  rebaseEntries(st, held, ap);
  // Dernier prix vu de chaque position, référence de secours d'une vente quand les deux sources de prix sont en panne.
  st.lastPx = Object.fromEntries(held.map((m) => [m, px(m) ? { p: px(m), t: now } : st.lastPx?.[m]]).filter(([, v]) => v));

  const usdcAmount = bal[usdc]?.amount ?? 0;
  const missing = held.filter(m => !px(m));
  const complete = missing.length === 0;
  if (!complete) log(`valorisation incomplète : ${missing.map(sym).join(", ")} ; contrôle de perte journalière différé`);
  const positionsValue = complete ? held.reduce((s, m) => s + bal[m].amount * px(m), 0) : NaN;
  const value = usdcAmount + positionsValue;
  const exposurePct = value > 0 ? (positionsValue / value) * 100 : 0;
  if (season && complete) { st.exposure.sum += exposurePct; st.exposure.n += 1; }
  const avgExposure = st.exposure.n ? st.exposure.sum / st.exposure.n : 0;

  const day = new Date().toISOString().slice(0, 10);
  if (complete) updateDay(st, { value, day, seasonId: season?.id ?? null });
  const dayPnlPct = st.dayStartValue ? (value / st.dayStartValue - 1) * 100 : 0;
  const ddDayPct = complete ? drawdownFromDayHighPct(st, value) : NaN;
  const maxDailyLoss = reg.commitments?.maxDailyLossPct ?? 2;
  const haltAt = CONFIG.dailyHaltPct;
  const pauseDay = season && CONFIG.losingDaysPause > 0 ? losingDayPause(st, day, season.id, CONFIG.losingDaysPause) : false;
  // Un journal illisible ne doit pas empêcher les stops : on continue le cycle, sans aucun achat (29/12).
  let nTrades = 0, journalOk = true;
  try { nTrades = tradesToday(); } catch (e) { journalOk = false; alert(`${e.message}. Stops maintenus, aucun achat`); }
  const maxTrades = CONFIG.maxTradesPerDay;

  if (complete) log(`valeur ${value.toFixed(2)} USDC (USDC ${usdcAmount.toFixed(2)}, positions ${positionsValue.toFixed(2)}) | jour ${dayPnlPct.toFixed(2)} % (depuis le plus haut ${ddDayPct.toFixed(2)} %) | exposition ${exposurePct.toFixed(1)} % (moy. ${avgExposure.toFixed(1)} %) | trades ${nTrades}${Number.isFinite(maxTrades) ? "/" + maxTrades : " (sans limite)"} | fin dans ${hoursLeft.toFixed(1)} h | univers ${universe.length}`);

  let extraTrades = 0; // échanges passés pendant ce cycle avant les entrées (ventes partielles)
  const sellAll = async (mint, reason, fraction = 1, final = false) => {
    const label = sym(mint);
    // Poussière tolérée, sauf en fin de saison : la photo finale exige 100 % USDC (21/12, revue).
    if (!final && px(mint) && bal[mint].amount * px(mint) < CONFIG.dustUsd) return;
    if (selling.has(mint)) { log(`  ${label} : une vente est déjà en cours, rien de plus`); return; }
    selling.add(mint);
    log(`SORTIE ${label} : ${reason}`);
    const partial = fraction < 1;
    const amountRaw = partial ? (bal[mint].raw * BigInt(Math.round(fraction * 1000))) / 1000n : bal[mint].raw;
    try {
      await executeSwap(ctx, { side: "sell", tokenMainnet: mint, amountRaw, dryRun: !LIVE, refPriceUsd: px(mint) ?? recentPx(mint), maxDeviation: 0.08, log });
      if (partial) { extraTrades += 1; if (LIVE) st.positions[mint].takeProfitTaken = true; }
      else if (LIVE) { delete st.positions[mint]; st.cooldowns[mint] = now; }
    } catch (e) { alert(`échec de la sortie ${label} (${reason}) : ${e.message.split("\n")[0].slice(0, 200)}. Position toujours ouverte, nouvel essai au prochain cycle`); }
    finally { selling.delete(mint); }
  };

  // 1. Fin de saison : tout en USDC.
  if (hoursLeft <= CONFIG.flattenHoursBeforeEnd) {
    for (const m of held) await sellAll(m, `fin de saison dans ${hoursLeft.toFixed(1)} h, retour en USDC`, 1, true);
    if (LIVE && held.length) {
      const left = Object.keys(await holdings(ctx)).filter((m) => m !== usdc);
      if (left.length) alert(`fin de saison : encore détenu ${left.map(sym).join(", ")} (même en poussière), à vendre avant la photo finale`);
    }
    return;
  }

  // 2. Perte journalière, mesurée depuis le plus haut du jour comme AudaceFI : tout en USDC et arrêt jusqu'à minuit UTC.
  // Un arrêt décidé avec un autre seuil (avant un changement de réglage) ne compte plus, mais le nouveau seuil
  // reste vérifié le même jour (18/12 : avant, l'ancien arrêt empêchait tout nouveau déclenchement).
  const haltedNow = st.haltedDay === day && st.haltedAtPct === haltAt;
  if (st.haltedDay === day && !haltedNow && !st.haltLiftLogged) { log(`  arrêt du jour pris au seuil ${st.haltedAtPct} %, levé par le nouveau seuil ${haltAt} %`); st.haltLiftLogged = true; }
  if (complete && !haltedNow && ddDayPct <= -haltAt) {
    st.haltedDay = day;
    st.haltedAtPct = haltAt;
    st.haltLiftLogged = false;
    log(`ARRÊT DU JOUR : ${ddDayPct.toFixed(2)} % depuis le plus haut du jour (seuil ${haltAt} %, engagement ${maxDailyLoss} %)`);
  }
  if (st.haltedDay === day && st.haltedAtPct === haltAt) {
    for (const m of held) await sellAll(m, "arrêt journalier");
    return;
  }

  // 3. Stops sur les positions ouvertes.
  for (const m of held) {
    const p = px(m);
    if (!p) { alert(`aucun prix pour ${sym(m)} (ni AudaceFI ni marché) : stops non vérifiés à ce cycle`); continue; }
    if (!st.positions[m] || st.positions[m].entryProvisional) st.positions[m] = adoptPosition(m, p, sym(m), Boolean(ap[m]), st.positions[m]);
    const pos = st.positions[m];
    const d = exitDecision(pos, p, now, CONFIG, { canTakeProfit: nTrades + extraTrades + 1 + held.length <= maxTrades });
    if (d.kind !== "garde") await sellAll(m, d.reason, d.fraction);
    else log(`  garde ${sym(m)} : ${(d.gain * 100).toFixed(1)} % depuis l'entrée, ${(d.fromPeak * 100).toFixed(1)} % depuis le plus haut (prix ${ap[m] ? "AudaceFI" : "marché"})`);
  }

  // 4. Données de marché de tout l'univers, une fois les positions protégées. Un instantané est écrit à chaque
  // cycle (journal/marche.jsonl et marche-dernier.json) : il sert au fantôme et aux analyses des signaux manqués.
  let marketOk = true;
  try { md = { ...md, ...(await marketData([...new Set([...universe, ...held, SOL_MAINNET])])) }; }
  catch (e) { marketOk = false; log(`données de marché indisponibles (${e.message}) : aucune entrée`); }
  if (marketOk) writeSnapshot({ ts: new Date().toISOString(), seasonId: season?.id ?? null, endsAt: season?.endsAt ?? null, justWoke, universe, md });

  // 5. Entrées.
  if (!complete) return;
  if (!marketOk) return;
  if (!journalOk) { log("  journal des ordres illisible : aucune entrée"); return; }
  const unknownEntry = held.filter((m) => st.positions[m]?.entryUnknown);
  if (unknownEntry.length) { log(`  position au prix d'entrée inconnu (${unknownEntry.map(sym).join(", ")}) : aucune entrée`); return; }
  if (noBuyNow()) { log("  vente avant veille ou arrêt en cours, aucune entrée"); return; }
  if (justWoke) { log(`  réveil après ${gapMin.toFixed(0)} min de sommeil du Mac : pas d'achat à ce cycle (réveil de nuit possible)`); return; }
  if (pauseDay) { log("  pause du jour : deux jours perdants de suite (réglage du bot), aucune entrée"); return; }
  const open = Object.keys(st.positions).filter((m) => held.includes(m)).length;
  const slots = CONFIG.maxPositions - open;
  const tradeBudgetOk = (k) => nTrades + extraTrades + open + 2 * k <= maxTrades; // on garde de quoi sortir de chaque position
  if (hoursLeft <= CONFIG.noEntryHoursBeforeEnd) { log("  plus d'entrée (fin de saison proche)"); return; }

  if (slots <= 0) return;
  // Plancher d'exposition : à moins de 24 h des entrées interdites, si la moyenne est trop basse, position SOL.
  // Depuis le 18/12, elle prend une place et la taille normale (15 %), comme toute position (avant : 20 % en plus).
  if (season && hoursLeft <= CONFIG.noEntryHoursBeforeEnd + 24 && avgExposure < CONFIG.exposureFloorPct && !held.includes(SOL_MAINNET) && tradeBudgetOk(1)) {
    const size = Math.floor(Math.min(value * CONFIG.positionPct, usdcAmount - 1));
    log(`PLANCHER D'EXPOSITION : moyenne ${avgExposure.toFixed(1)} % < ${CONFIG.exposureFloorPct} %, achat de SOL pour ${size} USDC`);
    try {
      const r = await track(SOL_MAINNET, executeSwap(ctx, { side: "buy", tokenMainnet: SOL_MAINNET, amount: size, dryRun: !LIVE, refPriceUsd: md[SOL_MAINNET]?.priceUsd, cancelIf: noBuyNow, log }));
      if (LIVE) st.positions[SOL_MAINNET] = { entry: r.priceUsd, peak: r.priceUsd, openedAt: now, symbol: "SOL", floor: true, entrySource: "audacefi" };
    } catch (e) { log(`  échec de l'achat plancher : ${e.message}`); }
    return;
  }

  let candidates = universe
    .filter((m) => !held.includes(m) && md[m])
    .filter((m) => now - (st.cooldowns[m] ?? 0) > CONFIG.reentryCooldownMin * 60e3)
    .map((m) => ({ mint: m, ...md[m] }))
    .filter((c) => isCandidate(c, CONFIG))
    .sort((a, b) => b.h1 - a.h1);
  log(`  candidats (${candidates.length}) : ${candidates.length ? candidates.slice(0, 5).map((c) => `${c.symbol} (1 h ${c.h1} %, 6 h ${c.h6} %)`).join(", ") : "aucun"}`);

  // Faux signaux (28/12) : le prix du marché doit être confirmé par AudaceFI (lib/regles.mjs). Revu à chaque cycle, sans pause.
  if (candidates.length && gapFilterOn(CONFIG, now)) {
    const cap = await audacePrices(candidates.map((c) => c.mint));
    candidates = candidates.filter((c) => {
      const g = checkMarketGap(c.priceUsd, cap[c.mint], CONFIG, now);
      if (!g.ok) log(`  ${c.symbol} écarté : ${gapText(g.gap)}`);
      return g.ok;
    });
  }

  // Le coffre d'AudaceFI doit détenir le jeton pour pouvoir nous le livrer. Sans coffre, le serveur
  // répond 502 à la co-signature (constaté le 07/12 sur CLAUDIA et Pois) : on écarte ces jetons.
  const vaultAuthority = deriveBenchPdas(new PublicKey(config.programId)).vaultAuthority;
  async function vaultCanPay(mint, usdcIn, priceUsd) {
    const m = config.mints.find((x) => x.mintMainnet === mint);
    if (!m) return false;
    try {
      const b = await conn.getTokenAccountBalance(deriveAta(new PublicKey(m.mintDevnet), vaultAuthority));
      return Number(b.value.uiAmountString) * priceUsd >= usdcIn * 1.2;
    } catch (e) {
      // Compte absent : le coffre n'a vraiment rien. Autre erreur (réseau) : on ne sait pas, pas de pause de 6 h.
      return /could not find account|Invalid param/i.test(e.message) ? false : null;
    }
  }

  let k = 0;
  for (const c of candidates) {
    if (k >= slots) break;
    if (!tradeBudgetOk(k + 1)) { log("  budget de trades du jour insuffisant pour une nouvelle entrée"); break; }
    const size = Math.floor(Math.min(value * CONFIG.positionPct, usdcAmount - 1));
    if (size < 10) { log("  pas assez d'USDC pour entrer"); break; }
    // 21/12 (revue) : demande de veille ou fin de saison pendant le cycle, revérifiées juste avant chaque achat.
    if (noBuyNow()) { log("  vente avant veille ou arrêt demandé pendant le cycle, aucun achat"); break; }
    if ((endsAt - Date.now()) / 3.6e6 <= CONFIG.noEntryHoursBeforeEnd) { log("  plus d'entrée (fin de saison proche)"); break; }
    const vault = await vaultCanPay(c.mint, size, c.priceUsd);
    if (vault === null) { log(`  ${c.symbol} : coffre AudaceFI illisible (réseau), essai au prochain cycle`); continue; }
    if (!vault) {
      log(`  ${c.symbol} écarté : le coffre AudaceFI ne peut pas livrer ce jeton (pause de 6 h)`);
      st.cooldowns[c.mint] = now - (CONFIG.reentryCooldownMin - 360) * 60e3; // pause de 6 h
      continue;
    }
    // Le contrôle du coffre attend le réseau : la demande de veille est relue juste après, puis à chaque étape de l'ordre
    // jusqu'à la diffusion (cancelIf). Avant le 29/12, une demande reçue pendant cette attente n'arrêtait pas l'achat.
    if (noBuyNow()) { log("  vente avant veille ou arrêt demandé pendant le cycle, aucun achat"); break; }
    log(`ENTRÉE ${c.symbol} pour ${size} USDC (1 h ${c.h1} %, 6 h ${c.h6} %, 5 min ${c.m5} %, liquidité ${Math.round(c.liquidityUsd)} $)`);
    try {
      const r = await track(c.mint, executeSwap(ctx, { side: "buy", tokenMainnet: c.mint, amount: size, dryRun: !LIVE, refPriceUsd: c.priceUsd, cancelIf: noBuyNow, log }));
      // Prix d'entrée = prix réellement payé (devis AudaceFI), pas le prix du marché vu par GeckoTerminal.
      if (LIVE) st.positions[c.mint] = { entry: r.priceUsd, peak: r.priceUsd, openedAt: now, symbol: c.symbol, entrySource: "audacefi" };
      k++;
    } catch (e) {
      // Achat abandonné pour la veille : le jeton n'y est pour rien, pas de pause sur lui.
      if (e instanceof SwapCancelled) { log(`  achat de ${c.symbol} abandonné : ${e.message}`); break; }
      if (e instanceof SwapUncertain) { alert(`achat de ${c.symbol} à l'issue inconnue : ${e.message}. Lancer node outils/rapprocher.mjs --ecrire`); break; }
      log(`  échec de l'entrée ${c.symbol} : ${e.message.split("\n")[0].slice(0, 200)} (pause de ${CONFIG.failedEntryPauseMin / 60} h sur ce jeton)`);
      st.cooldowns[c.mint] = now - (CONFIG.reentryCooldownMin - CONFIG.failedEntryPauseMin) * 60e3; // pause courte, pas de nouvel essai à chaque cycle
    }
  }
}

log(`Démarrage ${LIVE ? "EN RÉEL (devnet)" : "en simulation"}${BENCH_UNIVERSE ? ", univers = tout le banc" : ""} | ${JSON.stringify(CONFIG)}`);
const st = loadState();

// ---------- vente avant la mise en veille ou l'arrêt du Mac (16/12) ----------
// Pendant la veille, aucun stop ne protège les positions (AudaceFI n'a pas d'ordre stop). Avant de dormir, le bot
// vend donc tout. Ces ventes ne bloquent pas le rachat du jeton au réveil (pas de pause de 24 h).
//   SIGUSR1 : envoyé par sleepwatcher juste avant la veille (outils/avant-veille.sh), le bot reste lancé ;
//   SIGTERM : arrêt du Mac ou de la session, le bot vend puis s'arrête. Sauf si journal/redemarrage existe
//             (créé par la commande de redémarrage) : il s'arrête alors sans vendre.
let flattening = false;
let stopping = false; // arrêt du Mac demandé : plus aucun achat, même entre deux essais de vente
// Demande de veille reçue (24/12) : pas d'achat pendant 10 min. Avant, une fois la vente finie, un cycle pouvait
// racheter dans la vingtaine de secondes qui précède la veille, et la position restait sans stop.
let sleepAskedAt = 0;
const noBuyNow = () => flattening || stopping || Date.now() - sleepAskedAt < CONFIG.noEntryAfterSleepMin * 60e3;
const selling = new Set(); // jetons dont la vente est en cours (cycle et veille ne vendent jamais deux fois le même)
// Achats en cours (21/12, revue) : une demande de veille attend leur fin avant de lire les soldes, sinon un achat
// confirmé juste après la lecture restait ouvert pendant la veille alors que le bot écrivait « veille-ok ».
const inflight = new Map(); // ordre en cours -> jeton acheté
function track(mint, promise) {
  inflight.set(promise, mint);
  return promise.finally(() => inflight.delete(promise));
}
// Attente maximale d'un achat en cours : plus longue que le délai d'un envoi à AudaceFI (29/12 : 20 s ne suffisaient pas
// pour un envoi de 30 s, et l'achat confirmé ensuite était oublié).
const INFLIGHT_WAIT_MS = POST_TIMEOUT_MS + 5000;
// Prix de référence d'une vente quand AudaceFI ne donne pas de prix : le marché (6 s au plus, le Mac va s'endormir), puis
// le dernier prix vu par le cycle s'il a moins d'une heure. Rien = undefined, et executeSwap refuse alors la vente.
const LAST_PX_MAX_MIN = 60;
const recentPx = (m) => { const l = st.lastPx?.[m]; return l && Date.now() - l.t < LAST_PX_MAX_MIN * 60e3 ? l.p : undefined; };
async function fallbackPrice(m) {
  const d = await Promise.race([marketData([m]).catch(() => null), sleep(6000)]);
  const p = d?.[m]?.priceUsd;
  return p > 0 ? p : recentPx(m);
}
// Vend tout ce qui est détenu et renvoie les jetons qui restent après vérification des soldes. bought : achats qui
// viennent de se terminer ; le RPC peut les montrer avec un peu de retard, on relit alors les soldes quelques secondes.
// skip : jetons dont l'achat n'est pas fini, laissés de côté.
async function sellEverything(reason, { bought = [], skip = [] } = {}) {
  const ctx = await loadContext();
  const usdc = ctx.config.usdcMintMainnet;
  let bal = await holdings(ctx);
  for (let i = 0; i < 5 && bought.some((m) => !bal[m]); i++) { await sleep(1000); bal = await holdings(ctx); }
  const unseen = bought.filter((m) => !bal[m]);
  const held = Object.keys(bal).filter((m) => m !== usdc && !skip.includes(m));
  if (!held.length) { if (!unseen.length && !skip.length) log(`${reason} : rien à vendre, déjà tout en USDC`); return unseen; }
  const ap = await audacePrices(held);
  // Toutes les ventes en même temps (17/12) : le Mac s'endort une trentaine de secondes après la fermeture du
  // capot, et une vente prend 5 à 20 s. Une par une, la deuxième était coupée par la veille (Fartcoin à 08:41).
  await Promise.all(held.map(async (m) => {
    const label = st.positions[m]?.symbol ?? m.slice(0, 6);
    if (ap[m] && bal[m].amount * ap[m] < CONFIG.dustUsd) return;
    // Une vente déjà lancée par le cycle : on attend qu'elle finisse au lieu d'en lancer une deuxième.
    for (let i = 0; selling.has(m) && i < 60; i++) await sleep(500);
    if (selling.has(m)) return;
    selling.add(m);
    try {
      const pos = st.positions[m];
      const ref = ap[m] ?? (await fallbackPrice(m));
      const gain = pos && ref ? ` (${((ref / pos.entry - 1) * 100).toFixed(1)} % depuis l'entrée${ap[m] ? "" : ", prix de secours"})` : "";
      log(`SORTIE ${label} : ${reason}${gain}`);
      const cur = (await holdings(ctx))[m];
      if (!cur) return;
      await executeSwap(ctx, { side: "sell", tokenMainnet: m, amountRaw: cur.raw, dryRun: !LIVE, refPriceUsd: ref, maxDeviation: 0.08, log });
      if (LIVE) delete st.positions[m];
    } catch (e) { log(`  échec de la sortie ${label} : ${e.message.split("\n")[0].slice(0, 200)}`); }
    finally { selling.delete(m); }
  }));
  if (!LIVE) return [];
  // Vérification sur les soldes : la clôture n'est déclarée réussie que s'il ne reste rien.
  const after = await holdings(ctx);
  return [...unseen, ...Object.keys(after).filter((m) => m !== usdc && !(ap[m] && after[m].amount * ap[m] < CONFIG.dustUsd))];
}
// Renvoie true seulement si, après les ventes, il ne reste plus rien à vendre (vérifié sur les soldes) et qu'aucun achat
// n'est encore en cours ou à l'issue inconnue.
async function flatten(reason, warn = alert) {
  if (flattening) return false;
  flattening = true;
  const t0 = Date.now();
  let ok = false;
  try {
    const buys = [...inflight.keys()], buying = [...inflight.values()];
    let left;
    if (!buys.length) left = await sellEverything(reason);
    else {
      // Les positions déjà ouvertes partent tout de suite, sans attendre l'achat ; ce qu'il a acheté est vendu ensuite.
      log(`${reason} : ${buys.length} achat(s) en cours, vente du reste puis attente de leur fin (${INFLIGHT_WAIT_MS / 1000} s au plus)`);
      const first = sellEverything(reason, { skip: buying }).catch((e) => log(`  première vente en erreur : ${e.message}`));
      const results = await Promise.race([Promise.allSettled(buys), sleep(INFLIGHT_WAIT_MS)]);
      await first;
      left = await sellEverything(reason, { bought: (results ?? []).filter((r) => r.status === "fulfilled" && r.value?.status === "confirmed").map((r) => r.value.tokenMainnet) });
      if (!results) {
        left.push("achat encore en cours");
        // Vendu dès que l'achat se termine, si le Mac est toujours éveillé. Après un vrai sommeil, les stops reprennent la main.
        Promise.allSettled(buys).then(() => { if (!stopping && Date.now() - sleepAskedAt < CONFIG.noEntryAfterSleepMin * 60e3) return flatten(`${reason}, achat terminé après coup`); });
      } else if (results.some((r) => r.reason instanceof SwapUncertain)) left.push("achat à l'issue inconnue");
    }
    ok = left.length === 0;
    if (!ok) warn(`${reason} : ventes incomplètes, encore détenu ${left.map((m) => st.positions[m]?.symbol ?? (m.includes(" ") ? m : m.slice(0, 6))).join(", ")}`);
  } catch (e) { warn(`ERREUR pendant « ${reason} » : ${e.message}`); }
  finally {
    saveState(st);
    flattening = false;
    log(`${reason} : ${ok ? "terminé" : "INCOMPLET"} en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  return ok;
}
const DONE_FILE = join(ROOT, "journal", "veille-ok");
const RESTART_FILE = join(ROOT, "journal", "redemarrage");
// Pause courte (17/12) : outils/pause-courte.sh, lancé juste avant de fermer le capot, demande de garder les positions
// pour cette fermeture seulement. La demande vaut 2 h ; passé ce délai ou une fois utilisée, le bot revend à la fermeture.
const SHORT_PAUSE_FILE = join(ROOT, "journal", "pause-courte");
const SHORT_PAUSE_MAX_MIN = 120;
process.on("SIGUSR1", async () => {
  sleepAskedAt = Date.now();
  let keep = false;
  if (existsSync(SHORT_PAUSE_FILE)) {
    const askedAt = Date.parse(readFileSync(SHORT_PAUSE_FILE, "utf8").trim());
    unlinkSync(SHORT_PAUSE_FILE);
    keep = Number.isFinite(askedAt) && Date.now() - askedAt < SHORT_PAUSE_MAX_MIN * 60e3;
    log(keep ? "mise en veille du Mac : pause courte demandée, positions gardées" : "mise en veille du Mac : demande de pause courte trop ancienne, ignorée");
  }
  const ok = keep || (await flatten("mise en veille du Mac"));
  // veille-ok seulement si tout est vendu (ou gardé exprès) ; sinon veille-echec, que avant-veille.sh signale.
  writeFileSync(ok ? DONE_FILE : DONE_FILE.replace("veille-ok", "veille-echec"), new Date().toISOString());
});
process.on("SIGTERM", async () => {
  if (existsSync(RESTART_FILE)) { unlinkSync(RESTART_FILE); log("redémarrage demandé, arrêt sans vendre"); process.exit(0); }
  if (stopping) return;
  stopping = true;
  // 23/12 : nouveaux essais pendant 30 s si la vente échoue (le 22/12, réseau coupé, le bot avait abandonné en 0,2 s
  // et BIRB était resté ouvert). launchd laisse 40 s avant de couper le processus (ExitTimeOut).
  const until = Date.now() + 30e3;
  let ok = await flatten("arrêt du Mac", log);
  while (!ok && Date.now() < until) { await sleep(3000); ok = await flatten("arrêt du Mac, nouvel essai", log); }
  if (!ok) alert("arrêt du Mac : vente impossible malgré plusieurs essais, des positions peuvent rester ouvertes sans stop");
  process.exit(0);
});

for (;;) {
  try { await cycle(st); }
  catch (e) { log(`ERREUR de cycle : ${e instanceof SwapRefused ? "" : e.stack?.split("\n")[0] ?? ""} ${e.message}`); }
  saveState(st);
  if (ONCE) break;
  await sleep(CONFIG.cycleSec * 1000);
}
