#!/usr/bin/env node
// Bilan de la saison : résultat AudaceFI et résultat « coûts réels » estimé, côte à côte.
// Lecture seule : aucun ordre, aucune lecture de la clé du portefeuille.
//
//   node audacefi/bilan.mjs
//
// AudaceFI exécute au prix indicatif de Jupiter avec 0,10 % de frais. Sur le vrai réseau, un échange
// de memecoin coûte en plus les frais de la pool, l'impact sur le prix et les robots (MEV).
// Trois hypothèses de coût total par échange, frais AudaceFI compris : 0,3 % (mesuré), 0,45 % et 0,6 %.
import { readFileSync } from "node:fs";
import { api } from "./lib/client.mjs";
import { TOKEN_PROGRAM_ID } from "./lib/bench.mjs";
import { conn, loadContext, JOURNAL } from "./lib/execute.mjs";
import { readTrades, confirmedTrades, positionsFromTrades, REAL_COST, REAL_COST_TXT } from "./lib/trades.mjs";
import { loadMarket, marketAdvantage } from "./lib/marche.mjs";

let CAPITAL_DEPART = Number(process.env.BILAN_CAPITAL ?? 10000);
const FRAIS_AUDACEFI = 0.001;
const SCENARIOS = [["central", REAL_COST], ["prudent", 0.0045], ["pessimiste", 0.006]];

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
const trades = confirmedTrades(readTrades(JOURNAL)).filter((t) => t.ts >= DEPUIS);
const notionnel = (t) => (t.side === "buy" ? t.amountIn : t.amountOut ?? t.amountIn * (t.priceUsd ?? 0));
const volume = trades.reduce((s, t) => s + notionnel(t), 0);
const fraisPayes = trades.reduce((s, t) => s + (t.feeUsdc ?? 0), 0);

// Trades fermés : une position n'est fermée qu'une fois toute la quantité revendue (ventes partielles additionnées, 18/12).
const fermes = positionsFromTrades(trades).closed.map((p) => ({ token: p.token, achat: p.cost, vente: p.proceeds, ts: p.closedAt }));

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
  console.log(`Coûts réels ${nom.padEnd(10)} (${(cout * 100).toFixed(2)} %) ${usd(pnl - extra).padStart(14)}  ${pct(pnl - extra)}   coût en plus ${extra.toFixed(2)} USDC`);
}
// 28/12 : le prix AudaceFI est en retard sur le marché, ce qui avantage le bot (achats après une hausse).
const adv = marketAdvantage(loadMarket(new URL("./journal/marche.jsonl", import.meta.url), DEPUIS), trades.map((t) => ({ t: Date.parse(t.ts), mint: t.tokenMainnet, side: t.side, priceUsd: t.priceUsd, usd: notionnel(t) })));
const auMarche = pnl - volume * (REAL_COST - FRAIS_AUDACEFI) - adv.usd;
console.log(`Prix du marché + ${REAL_COST_TXT} ${usd(auMarche).padStart(18)}  ${pct(auMarche)}   avantage du prix AudaceFI ${usd(adv.usd)}${adv.missing ? `, ${adv.missing} ordre(s) sur ${adv.n} sans prix de marché` : ""}`);
console.log("");
console.log(`Trades fermés : ${fermes.length}`);
for (const f of fermes) {
  const brut = f.vente - f.achat;
  const reel = brut - (f.achat + f.vente) * (REAL_COST - FRAIS_AUDACEFI);
  console.log(`  ${f.ts.slice(5, 16)} ${f.token.padEnd(11)} AudaceFI ${usd(brut).padStart(14)}   coûts réels (central) ${usd(reel).padStart(14)}`);
}
const gagnants = fermes.filter((f) => f.vente > f.achat).length;
if (fermes.length) console.log(`  gagnants ${gagnants}/${fermes.length} chez AudaceFI, ${fermes.filter((f) => f.vente - f.achat - (f.achat + f.vente) * (REAL_COST - FRAIS_AUDACEFI) > 0).length}/${fermes.length} avec les coûts réels (central)`);

console.log("\nPortefeuilles papier : node fantome.mjs --bilan");
