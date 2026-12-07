#!/usr/bin/env node
// Swap sur le banc AudaceFI (devnet). Sans --execute, rien n'est envoyé :
// aucun appel POST, aucune lecture de la clé du portefeuille, aucune signature.
//
//   node audacefi/swap.mjs buy  <JETON> <montant USDC> [--execute]
//   node audacefi/swap.mjs sell <JETON> <quantité de jeton> [--execute]
//
// <JETON> = symbole de la liste autorisée (une fois gelée) ou adresse mainnet du jeton.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  ROOT, ApiError, getState, getAllowlist, getBench,
  postSwapIntent, postQuote, postSignature, postCosign, postResult,
} from "./lib/client.mjs";
import {
  buildPlayerOutputAtaIx, buildPostPriceIx, buildSwapIx,
  decodePriceAccount, derivePricePda, planBenchSwap, quoteBenchSwap, rawToHuman,
} from "./lib/bench.mjs";

const CATEGORY = process.env.AUDACEFI_CATEGORY || "degen";
const RPC = process.env.AUDACEFI_RPC_URL || "https://api.devnet.solana.com";
const MAX_USDC = Number(process.env.AUDACEFI_MAX_USDC_PER_TRADE || 500);
const WALLET_PATH = resolve(ROOT, process.env.AUDACEFI_WALLET_PATH || "../secrets/audacefi-wallet.json");
const JOURNAL = join(ROOT, "journal", "trades.jsonl");
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

const die = (msg) => { console.error(`ARRÊT : ${msg}`); process.exit(1); };

// ---------- arguments ----------
const args = process.argv.slice(2);
const execute = args.includes("--execute");
const [side, tokenArg, amountArg] = args.filter((a) => !a.startsWith("--"));
if (!["buy", "sell"].includes(side) || !tokenArg || !(Number(amountArg) > 0)) {
  die("usage : node audacefi/swap.mjs buy|sell <JETON> <montant> [--execute]");
}
const amountInHuman = Number(amountArg);

// ---------- contexte ----------
const [state, allowlist, config] = await Promise.all([getState(CATEGORY), getAllowlist(CATEGORY), getBench()]);
if (config.cluster !== "devnet") die(`cluster inattendu : ${config.cluster}`);

const usdcMainnet = config.usdcMintMainnet;
const bySymbol = (s) => allowlist.tokens.find((t) => t.symbol?.toUpperCase() === s.toUpperCase());
const tokenMainnet = bySymbol(tokenArg)?.mint ?? tokenArg;
try { new PublicKey(tokenMainnet); } catch { die(`jeton inconnu : ${tokenArg} (ni symbole de la liste, ni adresse)`); }
const allowEntry = allowlist.tokens.find((t) => t.mint === tokenMainnet);
const label = allowEntry?.symbol ?? tokenMainnet.slice(0, 6) + "…";

const plan = planBenchSwap({
  tokenInMainnet: side === "buy" ? usdcMainnet : tokenMainnet,
  tokenOutMainnet: side === "buy" ? tokenMainnet : usdcMainnet,
  amountInHuman,
}, config);
if (!plan.ok) die(plan.message);

const reg = state.registrations.find((r) => r.category === CATEGORY && r.walletAddress);
if (!reg) die(`aucune inscription avec portefeuille en ${CATEGORY}`);
const player = new PublicKey(reg.walletAddress);
const programId = new PublicKey(config.programId);
const poster = new PublicKey(config.poster);
const conn = new Connection(RPC, "confirmed");

// Dernier prix posté sur la chaîne (sert à l'estimation et au contrôle de cohérence du devis).
async function onchainPrice(mintDevnet) {
  const acc = await conn.getAccountInfo(derivePricePda(programId, new PublicKey(mintDevnet)));
  return acc ? decodePriceAccount(acc.data) : null;
}

function buildTx({ price, expo, blockhash }) {
  const tokenMintDevnet = new PublicKey(plan.tokenMintDevnet);
  const usdcMintDevnet = new PublicKey(plan.usdcMintDevnet);
  const tx = new Transaction().add(
    buildPlayerOutputAtaIx({ player, tokenMintDevnet, usdcMintDevnet, direction: plan.direction }),
    buildPostPriceIx({ programId, poster, mintDevnet: tokenMintDevnet, price, expo }),
    buildSwapIx({ programId, player, tokenMintDevnet, usdcMintDevnet, direction: plan.direction, amountIn: plan.amountInRaw }),
  );
  tx.feePayer = player;
  tx.recentBlockhash = blockhash;
  return tx;
}

function describe(price, expo) {
  const q = quoteBenchSwap({ direction: plan.direction, amountInRaw: plan.amountInRaw, price, expo, tokenDecimals: plan.tokenDecimals, usdcDecimals: plan.usdcDecimals });
  const outDec = plan.direction === "buy" ? plan.tokenDecimals : plan.usdcDecimals;
  const unit = Number(price) * 10 ** expo;
  return `prix ${unit} USD, reçu estimé ${rawToHuman(q.amountOutRaw, outDec)} ${plan.direction === "buy" ? label : "USDC"}, frais ${rawToHuman(q.feeUsdcRaw, plan.usdcDecimals)} USDC`;
}

function todaysTrades() {
  const day = new Date().toISOString().slice(0, 10);
  try {
    return readFileSync(JOURNAL, "utf8").trim().split("\n").filter(Boolean)
      .map((l) => JSON.parse(l)).filter((t) => t.status === "confirmed" && t.ts.startsWith(day)).length;
  } catch { return 0; }
}

function journal(entry) {
  mkdirSync(join(ROOT, "journal"), { recursive: true });
  appendFileSync(JOURNAL, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n");
}

console.log(`${side.toUpperCase()} ${amountInHuman} ${side === "buy" ? "USDC" : label} -> ${side === "buy" ? label : "USDC"} | joueur ${player.toBase58()} | ${CATEGORY}`);

// ---------- simulation (par défaut) ----------
if (!execute) {
  const last = await onchainPrice(plan.tokenMintDevnet);
  const { blockhash } = await conn.getLatestBlockhash();
  const price = last?.price ?? 1n, expo = last?.expo ?? 0;
  const tx = buildTx({ price, expo, blockhash });
  const size = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length;
  console.log(last
    ? `Dernier prix posté (${new Date(last.postedAt * 1000).toISOString()}) : ${describe(last.price, last.expo)}`
    : "Aucun prix posté sur la chaîne pour ce jeton (estimation impossible).");
  console.log(`Transaction construite : ${tx.instructions.length} instructions, ${size} octets, signataires attendus ${player.toBase58()} et ${poster.toBase58()}.`);
  tx.instructions.forEach((ix, i) => console.log(`  ix${i} ${ix.programId.toBase58()} comptes=${ix.keys.length} données=${ix.data.toString("hex")}`));
  console.log(`Saison active : ${state.season.active ? "oui" : `non (début ${state.season.upcoming?.startsAt ?? "?"})`}. Liste gelée : ${allowlist.allowlistFrozen}.`);
  console.log("SIMULATION : rien n'a été envoyé. Ajoutez --execute pour passer l'ordre.");
  process.exit(0);
}

// ---------- garde-fous avant exécution ----------
const season = state.season.active;
if (!season) die(`aucune saison active (prochaine : ${state.season.upcoming?.startsAt ?? "?"})`);
if (reg.seasonId !== season.id) die("l'inscription ne correspond pas à la saison active");
if (allowlist.allowlistFrozen && allowEntry && !allowEntry.eligible && !allowEntry.exempt) die(`${label} n'est pas éligible cette saison`);
const usdcValue = side === "buy" ? amountInHuman : null;
if (usdcValue !== null && usdcValue > MAX_USDC) die(`montant ${usdcValue} USDC au-dessus du plafond ${MAX_USDC} (AUDACEFI_MAX_USDC_PER_TRADE)`);
const maxTrades = reg.commitments?.maxTradesPerDay ?? 10;
if (todaysTrades() >= maxTrades) die(`plafond de ${maxTrades} trades par jour atteint (journal local)`);
if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) die("le RPC n'est pas le devnet");

let wallet;
try {
  const raw = readFileSync(WALLET_PATH, "utf8").trim();
  wallet = Keypair.fromSecretKey(raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
} catch (e) { die(`clé du portefeuille illisible (${WALLET_PATH}) : ${e.message}`); }
if (!wallet.publicKey.equals(player)) die(`la clé chargée (${wallet.publicKey.toBase58()}) n'est pas le portefeuille inscrit`);

// ---------- exécution ----------
const base = { side, token: label, tokenMainnet, amountIn: amountInHuman };
const { intentId } = await postSwapIntent({
  seasonId: season.id,
  category: CATEGORY,
  tokenInMint: side === "buy" ? usdcMainnet : tokenMainnet,
  tokenOutMint: side === "buy" ? tokenMainnet : usdcMainnet,
  amountIn: amountInHuman,
  idempotencyKey: randomUUID(),
});
console.log(`Intention ${intentId}`);

const quote = await postQuote(intentId, plan.amountInRaw.toString());
if (quote.kind === "route") die("devis de type route reçu sur une paire USDC");
if (quote.mintDevnet !== plan.tokenMintDevnet) die(`devis pour un autre jeton (${quote.mintDevnet})`);
if (quote.direction && quote.direction !== plan.direction) die(`devis dans le mauvais sens (${quote.direction})`);
if (quote.amountInRaw && BigInt(quote.amountInRaw) !== plan.amountInRaw) die("montant du devis différent de la demande");
const price = BigInt(quote.price), expo = quote.expo;
console.log(`Devis ${quote.quoteId} (expire ${quote.expiresAt}) : ${describe(price, expo)}`);

const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
const tx = buildTx({ price, expo, blockhash });
tx.partialSign(wallet);
const signature = bs58.encode(tx.signature);
await postSignature(intentId, signature);

let cosigned;
try {
  cosigned = await postCosign(intentId, {
    quoteId: quote.quoteId,
    transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
  });
} catch (e) {
  if (e instanceof ApiError && e.code.startsWith("COSIGN_") && e.code !== "COSIGN_CHAIN_ERROR") {
    const error = `cosign_refused:${e.code}${e.body?.reason ? `:${e.body.reason}` : ""} (nothing was broadcast)`;
    await postResult(intentId, { status: "failed", error });
    journal({ ...base, intentId, status: "refused", error });
    die(`refus du serveur ${e.code} : ${e.message}. Rien n'a été diffusé.`);
  }
  journal({ ...base, intentId, signature, status: "unknown", error: e.message });
  die(`issue inconnue à l'envoi (${e.message}). Vérifiez la signature ${signature} avant de recommencer.`);
}

const sent = cosigned.signature ?? signature;
console.log(`Envoyée : https://explorer.solana.com/tx/${sent}?cluster=devnet`);
try {
  const r = await conn.confirmTransaction({ signature: sent, blockhash, lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error(JSON.stringify(r.value.err));
} catch (e) {
  await postResult(intentId, { status: "failed", error: e.message });
  journal({ ...base, intentId, signature: sent, status: "failed", error: e.message });
  die(`échec sur la chaîne : ${e.message}`);
}
await postResult(intentId, { status: "confirmed" });
journal({ ...base, intentId, quoteId: quote.quoteId, price: quote.price, expo, signature: sent, status: "confirmed" });
console.log("CONFIRMÉ.");
