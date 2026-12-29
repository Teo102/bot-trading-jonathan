#!/usr/bin/env node
// Swap manuel sur le banc AudaceFI (devnet). Sans --execute, rien n'est envoyé.
//
//   node audacefi/swap.mjs buy  <JETON> <montant USDC> [--execute]
//   node audacefi/swap.mjs sell <JETON> <quantité | all> [--execute]
//
// <JETON> = symbole de la liste autorisée (une fois gelée) ou adresse mainnet du jeton.
import { PublicKey } from "@solana/web3.js";
import { api } from "./lib/client.mjs";
import { loadContext, executeSwap, devnetBalanceRaw, SwapRefused } from "./lib/execute.mjs";

const args = process.argv.slice(2);
const execute = args.includes("--execute");
const [side, tokenArg, amountArg] = args.filter((a) => !a.startsWith("--"));
const sellAll = side === "sell" && amountArg === "all";
if (!["buy", "sell"].includes(side) || !tokenArg || !(sellAll || Number(amountArg) > 0)) {
  console.error("usage : node audacefi/swap.mjs buy|sell <JETON> <montant|all> [--execute]");
  process.exit(1);
}

try {
  const ctx = await loadContext();
  const tokenMainnet = ctx.allowlist.tokens.find((t) => t.symbol?.toUpperCase() === tokenArg.toUpperCase())?.mint ?? tokenArg;
  try { new PublicKey(tokenMainnet); } catch { throw new SwapRefused(`jeton inconnu : ${tokenArg}`); }
  console.log(`Joueur ${ctx.player.toBase58()} | ${ctx.reg.category} | saison active : ${ctx.state.season.active ? "oui" : "non"}`);
  const amountRaw = sellAll ? await devnetBalanceRaw(ctx, tokenMainnet) : undefined;
  // Une vente réelle exige un prix de référence (29/12) : celui d'AudaceFI, avec la même marge de 8 % que le bot.
  const prix = side === "sell" && execute ? (await api(`/v1/market/prices?mints=${tokenMainnet}`)).prices?.[tokenMainnet] : null;
  const ref = prix?.status === "priced" ? { refPriceUsd: prix.priceUsd, maxDeviation: 0.08 } : {};
  await executeSwap(ctx, { side, tokenMainnet, amount: Number(amountArg), amountRaw, dryRun: !execute, ...ref });
  if (!execute) console.log("Rien n'a été envoyé. Ajoutez --execute pour passer l'ordre.");
} catch (e) {
  console.error(`ARRÊT : ${e.message}`);
  process.exit(1);
}
