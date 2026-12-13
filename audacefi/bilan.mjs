#!/usr/bin/env node
// Bilan de la saison : résultat AudaceFI et résultat « coûts réels » estimé, côte à côte.
// Lecture seule : aucun ordre, aucune lecture de la clé du portefeuille.
//
//   node audacefi/bilan.mjs
//
// AudaceFI exécute au prix indicatif de Jupiter avec 0,10 % de frais. Sur le vrai réseau, un échange
// de memecoin coûte en plus les frais de la pool, l'impact sur le prix et les robots (MEV).
// Trois hypothèses de coût total par échange, frais AudaceFI compris : 0,4 %, 0,6 % et 1,0 %.
import { readFileSync } from "node:fs";
import { api } from "./lib/client.mjs";
import { TOKEN_PROGRAM_ID } from "./lib/bench.mjs";
import { conn, loadContext, JOURNAL } from "./lib/execute.mjs";

let CAPITAL_DEPART = Number(process.env.BILAN_CAPITAL ?? 10000);
const FRAIS_AUDACEFI = 0.001;
const SCENARIOS = [["optimiste", 0.004], ["central", 0.006], ["pessimiste", 0.01]];

const ctx = await loadContext();
const usdc = ctx.config.usdcMintMainnet;

// Valeur actuelle : soldes réels sur le devnet, valorisés aux prix AudaceFI.
const devToMain = Object.fromEntries(ctx.config.mints.map((m) => [m.mintDevnet, m.mintMainnet]));
const res = await conn.getParsedTokenAccountsByOwner(ctx.player, { programId: TOKEN_PROGRAM_ID });
const bal = {};
for (const { account } of res.value) {
  const i = account.data.parsed.info;
  const m = devToMain[i.mint];
  if (m && Number(i.tokenAmount.uiAmountString) > 0) bal[m] = Number(i.tokenAmount.uiAmountString);
}
const held = Object.keys(bal).filter((m) => m !== usdc);
const prices = held.length ? (await api(`/v1/market/prices?mints=${held.join(",")}`)).prices ?? {} : {};
const symbols = Object.fromEntries(ctx.allowlist.tokens.map((t) => [t.mint, t.symbol]));
let valeur = bal[usdc] ?? 0;
const lignes = [];
for (const m of held) {
  const p = prices[m]?.priceUsd ?? 0;
  valeur += bal[m] * p;
  lignes.push(`${symbols[m] ?? m.slice(0, 6)} ${(bal[m] * p).toFixed(2)} USDC`);
}

// Échanges confirmés.
// Période : la saison en cours (ou BILAN_DEPUIS=AAAA-MM-JJ), capital = première valeur relevée par le bot dans la période.
const saison = ctx.state.season.active;
const DEPUIS = process.env.BILAN_DEPUIS ?? saison?.startsAt ?? "";
if (DEPUIS && !process.env.BILAN_CAPITAL) {
  try {
    const premiere = readFileSync(new URL("./journal/bot.log", import.meta.url), "utf8").split("\n")
      .map((l) => l.match(/^(\S+) \[LIVE\] valeur ([\d.]+) USDC/)).find((m) => m && m[1] >= DEPUIS);
    if (premiere) CAPITAL_DEPART = Number(premiere[2]);
  } catch {}
}
if (DEPUIS) console.log(`Période depuis ${DEPUIS}, capital de départ ${CAPITAL_DEPART.toFixed(2)} USDC`);
const trades = readFileSync(JOURNAL, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((t) => t.status === "confirmed" && t.ts >= DEPUIS);
const notionnel = (t) => (t.side === "buy" ? t.amountIn : t.amountOut ?? t.amountIn * (t.priceUsd ?? 0));
const volume = trades.reduce((s, t) => s + notionnel(t), 0);
const fraisPayes = trades.reduce((s, t) => s + (t.feeUsdc ?? 0), 0);

// Trades fermés : achat puis vente du même jeton, appariés dans l'ordre.
const ouverts = {};
const fermes = [];
for (const t of trades) {
  if (t.side === "buy") (ouverts[t.tokenMainnet] ??= []).push(t);
  else {
    const b = ouverts[t.tokenMainnet]?.shift();
    if (b) fermes.push({ token: t.token, achat: b.amountIn, vente: t.amountOut, ts: t.ts });
  }
}

const pnl = valeur - CAPITAL_DEPART;
const pct = (x) => `${x >= 0 ? "+" : ""}${((x / CAPITAL_DEPART) * 100).toFixed(2)} %`;
const usd = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)} USDC`;
const debut = trades[0]?.ts ?? new Date().toISOString();
const heures = (Date.now() - Date.parse(debut)) / 3.6e6;

console.log(`Bilan au ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, ${heures.toFixed(1)} h depuis le premier échange`);
console.log(`Valeur ${valeur.toFixed(2)} USDC (USDC ${(bal[usdc] ?? 0).toFixed(2)}${lignes.length ? ", " + lignes.join(", ") : ""})`);
console.log(`Échanges ${trades.length}, volume ${volume.toFixed(0)} USDC (${(volume / CAPITAL_DEPART).toFixed(1)} fois le capital), frais AudaceFI payés ${fraisPayes.toFixed(2)} USDC`);
console.log("");
console.log(`Résultat AudaceFI           ${usd(pnl).padStart(16)}  ${pct(pnl)}`);
for (const [nom, cout] of SCENARIOS) {
  const extra = volume * (cout - FRAIS_AUDACEFI);
  console.log(`Coûts réels ${nom.padEnd(10)} (${(cout * 100).toFixed(1)} %) ${usd(pnl - extra).padStart(14)}  ${pct(pnl - extra)}   coût en plus ${extra.toFixed(2)} USDC`);
}
console.log("");
console.log(`Trades fermés : ${fermes.length}`);
for (const f of fermes) {
  const brut = f.vente - f.achat;
  const reel = brut - (f.achat + f.vente) * (0.006 - FRAIS_AUDACEFI);
  console.log(`  ${f.ts.slice(5, 16)} ${f.token.padEnd(11)} AudaceFI ${usd(brut).padStart(14)}   coûts réels (central) ${usd(reel).padStart(14)}`);
}
const gagnants = fermes.filter((f) => f.vente > f.achat).length;
if (fermes.length) console.log(`  gagnants ${gagnants}/${fermes.length} chez AudaceFI, ${fermes.filter((f) => f.vente - f.achat - (f.achat + f.vente) * 0.005 > 0).length}/${fermes.length} avec les coûts réels (central)`);

// ---------- comparaison avec le bot fantôme (portefeuille papier, sans limite d'échanges, coûts réels) ----------
let fant = null;
try { fant = JSON.parse(readFileSync(new URL("./journal/fantome-state.json", import.meta.url), "utf8")); } catch {}
if (fant?.live0) {
  const mintsF = Object.keys(fant.positions);
  let prixF = {};
  if (mintsF.length) {
    const r = await api(`/v1/market/prices?mints=${mintsF.join(",")}`);
    for (const [m, p] of Object.entries(r.prices ?? {})) if (p.status === "priced") prixF[m] = p.priceUsd;
  }
  const valF = fant.usdc + mintsF.reduce((s, m) => s + fant.positions[m].qty * (prixF[m] ?? fant.positions[m].entry), 0);
  const capF = 10000;
  // Bot réel sur la même période : variation de valeur, puis la même chose avec 0,6 % par échange.
  const depuis = trades.filter((t) => t.ts >= fant.startedAt);
  const volDepuis = depuis.reduce((s, t) => s + (t.side === "buy" ? t.amountIn : (t.amountOut ?? 0)), 0);
  const reelAfi = valeur - fant.live0.value;
  const reelCouts = reelAfi - volDepuis * (0.006 - FRAIS_AUDACEFI);
  const p0 = (x, base) => `${x >= 0 ? "+" : ""}${((x / base) * 100).toFixed(2)} %`;
  const h = (Date.now() - Date.parse(fant.startedAt)) / 3.6e6;
  console.log("");
  console.log(`Fantôme depuis le ${fant.startedAt.slice(5, 16).replace("T", " ")} UTC (${h.toFixed(1)} h), même période pour les trois lignes`);
  console.log(`  Bot réel, résultat AudaceFI          ${usd(reelAfi).padStart(14)}  ${p0(reelAfi, fant.live0.value)}   ${depuis.length} échanges`);
  console.log(`  Bot réel, coûts réels (0,6 %)        ${usd(reelCouts).padStart(14)}  ${p0(reelCouts, fant.live0.value)}`);
  console.log(`  Fantôme 4 × 7,5 %, coûts réels        ${usd(valF - capF).padStart(14)}  ${p0(valF - capF, capF)}   ${fant.nSwaps} échanges, ${fant.costsPaid.toFixed(2)} USDC de coûts`);
}

// ---------- fantôme (4 × 7,5 %) contre témoin (2 × 15 %, règles du bot réel), même départ, mêmes prix, mêmes frais ----------
if (fant?.comparison && fant?.control) {
  const c = fant.comparison;
  const mints = [...new Set([...Object.keys(fant.positions), ...Object.keys(fant.control.positions)])];
  let prix = {};
  if (mints.length) {
    const r = await api(`/v1/market/prices?mints=${mints.join(",")}`);
    for (const [m, p] of Object.entries(r.prices ?? {})) if (p.status === "priced") prix[m] = p.priceUsd;
  }
  const valeurDe = (b) => b.usdc + Object.entries(b.positions).reduce((s, [m, p]) => s + p.qty * (prix[m] ?? p.entry), 0);
  const ligne = (nom, b, stats, n) => {
    const v = valeurDe(b);
    const g = v - c.initial;
    console.log(`  ${nom.padEnd(30)} ${usd(g).padStart(14)}  ${g >= 0 ? "+" : ""}${((g / c.initial) * 100).toFixed(2)} %   baisse max ${(-(stats?.maxDrawdown ?? 0) * 100).toFixed(2)} %   ${n} positions ouvertes, ${b.nSwaps} échanges au total`);
  };
  const h = (Date.now() - Date.parse(c.start)) / 3.6e6;
  console.log("");
  console.log(`Fantôme contre témoin, depuis le ${c.start.slice(5, 16).replace("T", " ")} UTC (${h.toFixed(1)} h), départ commun ${c.initial.toFixed(2)} USDC, coûts réels`);
  ligne("Fantôme 4 positions de 7,5 %", fant, c.phantom, Object.keys(fant.positions).length);
  ligne("Témoin 2 positions de 15 %", fant.control, c.control, Object.keys(fant.control.positions).length);
  console.log(`  (baisse max relevée par le fantôme à chaque cycle complet, dernier relevé ${(c.asOf ?? "?").slice(11, 16)} UTC)`);
}
