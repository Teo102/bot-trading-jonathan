#!/usr/bin/env node
// Rapproche le journal des ordres avec la chaîne (18/12/2026, revue de Jonathan).
// Pour chaque ordre diffusé dont l'issue est inconnue (« pending », « unknown » ou ancien « failed »), regarde la
// transaction sur le devnet et ajoute au journal une ligne qui tranche : « confirmed » avec les quantités réelles,
// ou « failed » vérifié. La ligne d'origine reste, la nouvelle porte reconciles = son intentId.
//
//   node outils/rapprocher.mjs            affiche ce qu'il trouverait, n'écrit rien
//   node outils/rapprocher.mjs --ecrire   ajoute les lignes au journal
import { conn, loadContext, chainOutcome, journal, JOURNAL } from "../lib/execute.mjs";
import { readTrades, uncertainTrades } from "../lib/trades.mjs";

const ECRIRE = process.argv.includes("--ecrire");
const ctx = await loadContext();
const devnetOf = (mainnet) => ctx.config.mints.find((m) => m.mintMainnet === mainnet)?.mintDevnet;
const usdcDevnet = devnetOf(ctx.config.usdcMintMainnet);

const todo = uncertainTrades(readTrades(JOURNAL));
if (!todo.length) { console.log("Aucun ordre à l'issue inconnue."); process.exit(0); }
// 21/12 (revue) : on ne tranche que sur preuve. Une transaction introuvable reste incertaine tant que son blockhash
// peut encore être accepté ; une transaction confirmée dont on ne lit pas les quantités reste aussi en attente.
const height = await conn.getBlockHeight("confirmed");
for (const t of todo) {
  const o = await chainOutcome(t.signature, ctx.player);
  const tokenDev = devnetOf(t.tokenMainnet);
  const outMint = t.side === "buy" ? tokenDev : usdcDevnet;
  const inMint = t.side === "buy" ? usdcDevnet : tokenDev;
  const head = `${t.ts.slice(0, 16)} ${t.side} ${t.token} (noté ${t.status})`;
  let line;
  if (o.state === "confirmed") {
    const out = o.deltas?.[outMint];
    if (!(Number.isFinite(out) && out > 0)) { console.log(`${head} : confirmée, mais quantités illisibles pour l'instant, rapprochement reporté`); continue; }
    const spent = -(o.deltas[inMint] ?? 0) || t.amountIn;
    line = { ts: t.ts, side: t.side, token: t.token, tokenMainnet: t.tokenMainnet, amountIn: spent, intentId: t.intentId, signature: t.signature,
      priceUsd: t.priceUsd ?? (t.side === "buy" ? spent / out : out / spent), amountOut: out, amountOutSource: "chaine", status: "confirmed",
      reconciles: t.intentId, reconciledAt: new Date().toISOString(), note: `noté « ${t.status} », retrouvé sur la chaîne` };
  } else if (o.state === "failed") {
    line = { ts: t.ts, side: t.side, token: t.token, tokenMainnet: t.tokenMainnet, amountIn: t.amountIn, intentId: t.intentId, signature: t.signature,
      status: "failed", chainChecked: true, reconciles: t.intentId, reconciledAt: new Date().toISOString(), error: o.error };
  } else if (t.lastValidBlockHeight && height > t.lastValidBlockHeight + 150) {
    // Blockhash expiré depuis longtemps : la transaction ne peut plus jamais être acceptée.
    line = { ts: t.ts, side: t.side, token: t.token, tokenMainnet: t.tokenMainnet, amountIn: t.amountIn, intentId: t.intentId, signature: t.signature,
      status: "failed", chainChecked: true, reconciles: t.intentId, reconciledAt: new Date().toISOString(), error: "absente de la chaîne, blockhash expiré" };
  } else {
    console.log(`${head} : introuvable${t.lastValidBlockHeight ? ", blockhash encore valable" : " et blockhash inconnu"}, reste incertaine (à vérifier à la main sur l'explorateur)`);
    continue;
  }
  console.log(`${head} : ${line.status}${line.status === "confirmed" ? `, ${line.amountIn} -> ${line.amountOut}` : ` (${line.error})`}`);
  if (ECRIRE) journal(line);
}
if (!ECRIRE) console.log("\nRien n'a été écrit. Relancer avec --ecrire pour ajouter ces lignes au journal.");
