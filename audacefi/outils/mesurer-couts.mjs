#!/usr/bin/env node
// Mesure le coût réel d'un échange sur le réseau principal, en lecture seule (aucun ordre, aucune clé) :
// devis Jupiter pour acheter 1 500 USDC de chaque jeton déjà tradé, puis pour revendre aussitôt la quantité reçue.
// Coût par échange = 1 - racine(USDC revenus / USDC dépensés). Compris : frais de pool, écart de prix et impact.
// Pas compris : glissement entre le devis et l'exécution, robots, frais de réseau. C'est donc un minimum.
//   node outils/mesurer-couts.mjs [montant USDC]
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readTrades, confirmedTrades } from "../lib/trades.mjs";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const montant = Number(process.argv[2] ?? 1500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function devis(from, to, amount) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${from}&outputMint=${to}&amount=${amount}&slippageBps=100`);
    if (r.status === 429) { await sleep(5000 * (i + 1)); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.outAmount) throw new Error(`HTTP ${r.status} ${j.error ?? ""}`);
    return j.outAmount;
  }
  throw new Error("trop de requêtes");
}
const vol = {};
for (const t of confirmedTrades(readTrades(join(ROOT, "journal", "trades.jsonl")))) {
  const v = (vol[t.tokenMainnet] ??= { sym: t.token.trim(), usd: 0 });
  v.usd += t.side === "buy" ? t.amountIn : t.amountOut ?? 0;
}
let somme = 0, poids = 0;
const lignes = [];
for (const [mint, v] of Object.entries(vol)) {
  try {
    const qty = await devis(USDC, mint, Math.round(montant * 1e6));
    await sleep(1200);
    const back = Number(await devis(mint, USDC, qty)) / 1e6;
    const c = 1 - Math.sqrt(back / montant);
    somme += c * v.usd; poids += v.usd;
    lignes.push([c, `${v.sym.padEnd(12)} ${(c * 100).toFixed(3).padStart(7)} % par échange   volume tradé ${v.usd.toFixed(0).padStart(6)} USDC`]);
  } catch (e) { lignes.push([9, `${v.sym.padEnd(12)} pas de devis (${e.message})`]); }
  await sleep(1200);
}
console.log(`${new Date().toISOString().slice(0, 16)} UTC, aller-retour de ${montant} USDC`);
for (const [, l] of lignes.sort((a, b) => a[0] - b[0])) console.log(l);
if (poids) console.log(`Moyenne pondérée par notre volume : ${((somme / poids) * 100).toFixed(3)} % par échange`);
