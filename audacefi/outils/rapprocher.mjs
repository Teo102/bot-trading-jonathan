#!/usr/bin/env node
// Rapproche le journal des ordres avec la chaîne (18/12/2026, revue de Jonathan).
// Pour chaque ordre diffusé dont l'issue est inconnue (« pending », « unknown » ou ancien « failed »), regarde la
// transaction sur le devnet et ajoute au journal une ligne qui tranche : « confirmed » avec les quantités réelles,
// ou « failed » vérifié. La ligne d'origine reste, la nouvelle porte reconciles = son intentId.
//
//   node outils/rapprocher.mjs            affiche ce qu'il trouverait, n'écrit rien
//   node outils/rapprocher.mjs --ecrire   ajoute les lignes au journal
import { loadContext, chainOutcome, journal, JOURNAL } from "../lib/execute.mjs";
import { readTrades, uncertainTrades } from "../lib/trades.mjs";

const ECRIRE = process.argv.includes("--ecrire");
const ctx = await loadContext();
const devnetOf = (mainnet) => ctx.config.mints.find((m) => m.mintMainnet === mainnet)?.mintDevnet;
const usdcDevnet = devnetOf(ctx.config.usdcMintMainnet);

const todo = uncertainTrades(readTrades(JOURNAL));
if (!todo.length) { console.log("Aucun ordre à l'issue inconnue."); process.exit(0); }
for (const t of todo) {
  const o = await chainOutcome(t.signature, ctx.player);
  const tokenDev = devnetOf(t.tokenMainnet);
  const outMint = t.side === "buy" ? tokenDev : usdcDevnet;
  const inMint = t.side === "buy" ? usdcDevnet : tokenDev;
  let line;
  if (o.state === "confirmed") {
    const out = o.deltas[outMint] ?? 0;
    const spent = -(o.deltas[inMint] ?? 0) || t.amountIn;
    line = { ts: t.ts, side: t.side, token: t.token, tokenMainnet: t.tokenMainnet, amountIn: spent, intentId: t.intentId, signature: t.signature,
      priceUsd: t.priceUsd ?? (t.side === "buy" ? spent / out : out / spent), amountOut: out, status: "confirmed", reconciles: t.intentId,
      reconciledAt: new Date().toISOString(), note: `noté « ${t.status} », retrouvé sur la chaîne` };
  } else {
    line = { ts: t.ts, side: t.side, token: t.token, tokenMainnet: t.tokenMainnet, amountIn: t.amountIn, intentId: t.intentId, signature: t.signature,
      status: "failed", chainChecked: true, reconciles: t.intentId, reconciledAt: new Date().toISOString(), error: o.error ?? `transaction ${o.state} sur la chaîne` };
  }
  console.log(`${t.ts.slice(0, 16)} ${t.side} ${t.token} (noté ${t.status}) : ${o.state}${o.state === "confirmed" ? `, ${line.amountIn} -> ${line.amountOut}` : ""}`);
  if (ECRIRE) journal(line);
}
if (!ECRIRE) console.log("\nRien n'a été écrit. Relancer avec --ecrire pour ajouter ces lignes au journal.");
