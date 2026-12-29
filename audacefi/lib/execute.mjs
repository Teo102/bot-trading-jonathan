// Exécution d'un swap sur le banc AudaceFI (devnet), réutilisable par swap.mjs et bot.mjs.
// En simulation (dryRun), aucun appel POST, aucune lecture de la clé du portefeuille.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { readTrades, uncertainTrades } from "./trades.mjs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  ROOT, READ_TIMEOUT_MS, ApiError, getState, getAllowlist, getBench,
  postSwapIntent, postQuote, postSignature, postCosign, postResult,
} from "./client.mjs";
import {
  buildPlayerOutputAtaIx, buildPostPriceIx, buildSwapIx, deriveAta,
  decodePriceAccount, derivePricePda, planBenchSwap, quoteBenchSwap, rawToHuman,
} from "./bench.mjs";

export const CATEGORY = process.env.AUDACEFI_CATEGORY || "degen";
const RPC = process.env.AUDACEFI_RPC_URL || "https://api.devnet.solana.com";
const MAX_USDC = Number(process.env.AUDACEFI_MAX_USDC_PER_TRADE || 2000);
const WALLET_PATH = resolve(ROOT, process.env.AUDACEFI_WALLET_PATH || "../secrets/audacefi-wallet.json");
export const JOURNAL = join(ROOT, "journal", "trades.jsonl");
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export const conn = new Connection(RPC, {
  commitment: "confirmed",
  fetch: (url, opts) => fetch(url, { ...opts, signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
});

export class SwapRefused extends Error {}
// Ordre diffusé dont on ne sait pas s'il a eu lieu : le bot ne doit pas acheter tant que ce n'est pas tiré au clair.
export class SwapUncertain extends Error {}
// Achat abandonné avant toute diffusion parce que l'appelant n'en veut plus (veille ou arrêt demandé, 29/12).
export class SwapCancelled extends SwapRefused {}

export function journal(entry) {
  mkdirSync(join(ROOT, "journal"), { recursive: true });
  appendFileSync(JOURNAL, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n");
}

// Ordres du jour UTC : confirmés, plus ceux dont l'issue est inconnue (ils ont peut-être eu lieu).
// Le journal est lu ligne par ligne : une ligne tronquée ne remet plus le compteur à zéro (18/12).
export function tradesToday() {
  const day = new Date().toISOString().slice(0, 10);
  const rows = readTrades(JOURNAL).filter((t) => t.ts.startsWith(day));
  return rows.filter((t) => t.status === "confirmed").length + uncertainTrades(rows).length;
}

// Issue réelle d'une transaction sur le devnet (18/12, revue de Jonathan : deux ordres Fartcoin notés « failed »
// le 17/12 avaient bien eu lieu). Renvoie { state: "confirmed" | "failed" | "absent", deltas } où deltas donne,
// pour chaque mint devnet, la variation du solde du joueur.
export async function chainOutcome(signature, player) {
  const st = (await conn.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  if (!st) return { state: "absent" };
  if (st.err) return { state: "failed", error: JSON.stringify(st.err) };
  if (st.confirmationStatus !== "confirmed" && st.confirmationStatus !== "finalized") return { state: "absent" };
  const tx = await conn.getParsedTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
  // Confirmée mais détail pas encore lisible : on le dit (deltas null) plutôt que de renvoyer des soldes vides.
  if (!tx?.meta) return { state: "confirmed", deltas: null, slot: st.slot };
  const deltas = {};
  const owner = player.toBase58();
  for (const [list, sign] of [[tx?.meta?.preTokenBalances, -1], [tx?.meta?.postTokenBalances, 1]]) {
    for (const b of list ?? []) {
      if (b.owner !== owner) continue;
      deltas[b.mint] = (deltas[b.mint] ?? 0) + sign * Number(b.uiTokenAmount.uiAmountString ?? 0);
    }
  }
  return { state: "confirmed", deltas, slot: st.slot };
}

export async function loadContext() {
  const [state, allowlist, config] = await Promise.all([getState(CATEGORY), getAllowlist(CATEGORY), getBench()]);
  if (config.cluster !== "devnet") throw new SwapRefused(`cluster inattendu : ${config.cluster}`);
  const reg = state.registrations.find((r) => r.category === CATEGORY && r.walletAddress);
  if (!reg) throw new SwapRefused(`aucune inscription avec portefeuille en ${CATEGORY}`);
  return { state, allowlist, config, reg, player: new PublicKey(reg.walletAddress) };
}

// Solde brut (unités entières) du jumeau devnet d'un jeton dans le portefeuille du joueur.
export async function devnetBalanceRaw(ctx, tokenMainnet) {
  const m = ctx.config.mints.find((x) => x.mintMainnet === tokenMainnet);
  if (!m) return 0n;
  try {
    const b = await conn.getTokenAccountBalance(deriveAta(new PublicKey(m.mintDevnet), ctx.player));
    return BigInt(b.value.amount);
  } catch { return 0n; }
}

let walletCache = null;
function loadWallet(player) {
  if (walletCache) return walletCache;
  let w;
  try {
    const raw = readFileSync(WALLET_PATH, "utf8").trim();
    w = Keypair.fromSecretKey(raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
  } catch (e) { throw new SwapRefused(`clé du portefeuille illisible (${WALLET_PATH}) : ${e.message}`); }
  if (!w.publicKey.equals(player)) throw new SwapRefused(`la clé chargée (${w.publicKey.toBase58()}) n'est pas le portefeuille inscrit`);
  return (walletCache = w);
}

/**
 * side "buy" : amount = USDC dépensés. side "sell" : amount = quantité de jeton, ou amountRaw (bigint) pour tout vendre.
 * refPriceUsd : prix de marché attendu ; le devis est refusé s'il s'en écarte de plus de maxDeviation. Obligatoire pour
 * une vente réelle (29/12) : sans lui, elle partait à n'importe quel prix.
 * cancelIf (facultatif) : fonction relue à chaque étape avant la diffusion ; si elle renvoie vrai, l'ordre est abandonné.
 */
export async function executeSwap(ctx, { side, tokenMainnet, amount, amountRaw, dryRun = true, refPriceUsd, maxDeviation = 0.03, cancelIf = () => false, log = console.log }) {
  const { config, allowlist, state, reg, player } = ctx;
  const usdcMainnet = config.usdcMintMainnet;
  const allowEntry = allowlist.tokens.find((t) => t.mint === tokenMainnet);
  const label = allowEntry?.symbol ?? tokenMainnet.slice(0, 6) + "…";
  const token = config.mints.find((m) => m.mintMainnet === tokenMainnet);
  if (!token) throw new SwapRefused(`${label} n'a pas de jumeau devnet`);
  const amountInHuman = amountRaw !== undefined ? rawToHuman(amountRaw, token.decimals) : amount;

  const plan = planBenchSwap({
    tokenInMainnet: side === "buy" ? usdcMainnet : tokenMainnet,
    tokenOutMainnet: side === "buy" ? tokenMainnet : usdcMainnet,
    amountInHuman,
  }, config);
  if (!plan.ok) throw new SwapRefused(plan.message);
  if (amountRaw !== undefined) plan.amountInRaw = amountRaw;
  if (plan.amountInRaw <= 0n) throw new SwapRefused("montant nul");

  const programId = new PublicKey(config.programId);
  const poster = new PublicKey(config.poster);
  const buildTx = ({ price, expo, blockhash }) => {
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
  };
  const estimate = (price, expo) => {
    const q = quoteBenchSwap({ direction: plan.direction, amountInRaw: plan.amountInRaw, price, expo, tokenDecimals: plan.tokenDecimals, usdcDecimals: plan.usdcDecimals });
    const outDec = plan.direction === "buy" ? plan.tokenDecimals : plan.usdcDecimals;
    return { unitUsd: Number(price) * 10 ** expo, out: rawToHuman(q.amountOutRaw, outDec), fee: rawToHuman(q.feeUsdcRaw, plan.usdcDecimals) };
  };
  const what = `${side.toUpperCase()} ${amountInHuman} ${side === "buy" ? "USDC" : label} -> ${side === "buy" ? label : "USDC"}`;

  if (dryRun) {
    const acc = await conn.getAccountInfo(derivePricePda(programId, new PublicKey(plan.tokenMintDevnet)));
    const last = acc ? decodePriceAccount(acc.data) : null;
    const { blockhash } = await conn.getLatestBlockhash();
    const tx = buildTx({ price: last?.price ?? 1n, expo: last?.expo ?? 0, blockhash });
    const e = last ? estimate(last.price, last.expo) : null;
    log(`SIMULATION ${what} | ${e ? `dernier prix posté ${e.unitUsd} USD, reçu estimé ${e.out}, frais ${e.fee} USDC` : "aucun prix posté"} | ${tx.instructions.length} instructions`);
    return { status: "simulated", what };
  }

  // ---------- garde-fous ----------
  const season = state.season.active;
  if (!season) throw new SwapRefused(`aucune saison active (prochaine : ${state.season.upcoming?.startsAt ?? "?"})`);
  if (reg.seasonId !== season.id) throw new SwapRefused("l'inscription ne correspond pas à la saison active");
  if (side === "buy" && allowEntry && !allowEntry.eligible && !allowEntry.exempt) throw new SwapRefused(`${label} n'est pas éligible cette saison`);
  if (side === "buy" && amountInHuman > MAX_USDC) throw new SwapRefused(`achat de ${amountInHuman} USDC au-dessus du plafond ${MAX_USDC}`);
  // Depuis le 16/12, le bot ne suit plus l'engagement de 10 trades par jour (il ne compte pas pour le classement).
  // Ce plafond large ne sert qu'à arrêter une boucle d'achats en cas de bug.
  // Il ne bloque que les achats : une vente réduit le risque et doit toujours rester possible (18/12).
  const maxTrades = Number(process.env.AUDACEFI_MAX_TRADES_PER_DAY || 40);
  if (side === "buy" && tradesToday() >= maxTrades) throw new SwapRefused(`plafond de ${maxTrades} trades par jour atteint (achats bloqués, ventes permises)`);
  // Un ordre à l'issue inconnue peut avoir eu lieu : pas de nouvel achat tant qu'il n'est pas rapproché.
  if (side === "buy") {
    // Sans limite de durée (21/12, revue) : le blocage tient jusqu'au rapprochement définitif.
    const u = uncertainTrades(readTrades(JOURNAL));
    if (u.length) throw new SwapRefused(`${u.length} ordre(s) à l'issue inconnue (${u.map((t) => t.token).join(", ")}), achats suspendus : lancer node outils/rapprocher.mjs`);
  }
  if (side === "sell" && !(Number.isFinite(refPriceUsd) && refPriceUsd > 0)) throw new SwapRefused(`vente de ${label} sans prix de référence : devis impossible à contrôler, rien n'a été envoyé`);
  if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) throw new SwapRefused("le RPC n'est pas le devnet");
  const wallet = loadWallet(player);
  const CANCELLED = "veille ou arrêt demandé avant la diffusion";
  if (cancelIf()) throw new SwapCancelled(CANCELLED);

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

  const quote = await postQuote(intentId, plan.amountInRaw.toString());
  const abandon = async (msg, Err = SwapRefused) => {
    await postResult(intentId, { status: "failed", error: `client_abort: ${msg} (nothing was broadcast)` }).catch(() => {});
    journal({ ...base, intentId, status: "aborted", error: msg });
    throw new Err(msg);
  };
  if (cancelIf()) await abandon(CANCELLED, SwapCancelled);
  if (quote.kind === "route") await abandon("devis de type route sur une paire USDC");
  if (quote.mintDevnet !== plan.tokenMintDevnet) await abandon(`devis pour un autre jeton (${quote.mintDevnet})`);
  if (quote.direction && quote.direction !== plan.direction) await abandon(`devis dans le mauvais sens (${quote.direction})`);
  if (quote.amountInRaw && BigInt(quote.amountInRaw) !== plan.amountInRaw) await abandon("montant du devis différent de la demande");
  const price = BigInt(quote.price), expo = quote.expo;
  const e = estimate(price, expo);
  // Contrôle dans un seul sens (13/12/2026) : on refuse un devis défavorable (achat plus cher, vente moins chère
  // que le marché). Un devis favorable est accepté jusqu'à 25 %, au-delà le prix est jugé incohérent.
  // Le 11/12, un achat d'ACT 4 % moins cher que GeckoTerminal avait été refusé ; le témoin papier l'a pris (+154 USDC).
  if (refPriceUsd) {
    const dev = e.unitUsd / refPriceUsd - 1;
    const adverse = side === "buy" ? dev : -dev;
    if (adverse > maxDeviation) await abandon(`prix du devis ${e.unitUsd} défavorable de ${(adverse * 100).toFixed(1)} % par rapport au marché ${refPriceUsd} (> ${maxDeviation * 100} %)`);
    if (adverse < -0.25) await abandon(`prix du devis ${e.unitUsd} incohérent avec le marché ${refPriceUsd} (écart ${(dev * 100).toFixed(1)} %)`);
  }
  log(`${what} | devis ${quote.quoteId} : prix ${e.unitUsd} USD, reçu estimé ${e.out}, frais ${e.fee} USDC`);

  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
  if (cancelIf()) await abandon(CANCELLED, SwapCancelled);
  const tx = buildTx({ price, expo, blockhash });
  tx.partialSign(wallet);
  const signature = bs58.encode(tx.signature);
  // L'intention et la signature sont notées avant toute diffusion : si le bot s'arrête au milieu,
  // l'ordre reste visible comme « pending » et peut être retrouvé sur la chaîne.
  journal({ ...base, intentId, quoteId: quote.quoteId, priceUsd: e.unitUsd, amountOutEstimate: e.out, signature, lastValidBlockHeight, status: "pending" });
  await postSignature(intentId, signature);
  // Dernier moment pour renoncer : l'appel suivant (co-signature) diffuse la transaction.
  if (cancelIf()) await abandon(CANCELLED, SwapCancelled);

  const outMint = plan.direction === "buy" ? plan.tokenMintDevnet : plan.usdcMintDevnet;
  // Attend l'issue sur la chaîne jusqu'à l'expiration du blockhash (environ 1 min 30), puis tranche.
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      const o = await chainOutcome(signature, player).catch(() => null);
      if (o && o.state !== "absent") return o;
      const h = await conn.getBlockHeight("confirmed").catch(() => 0);
      if (h > lastValidBlockHeight + 10) return (await chainOutcome(signature, player).catch(() => null)) ?? { state: "unknown" };
      await new Promise((r) => setTimeout(r, 3000));
    }
    return { state: "unknown" };
  };
  const finish = async (o, note) => {
    if (o.state === "confirmed") {
      await postResult(intentId, { status: "confirmed" }).catch(() => {});
      const real = o.deltas?.[outMint];
      const fromChain = Number.isFinite(real) && real > 0;
      // amountOutSource dit d'où vient la quantité : lue dans la transaction, ou estimée d'après le devis.
      const entry = { ...base, intentId, quoteId: quote.quoteId, priceUsd: e.unitUsd, amountOut: fromChain ? real : e.out,
        amountOutSource: fromChain ? "chaine" : "devis", feeUsdc: e.fee, signature, status: "confirmed", ...(note ? { note } : {}) };
      journal(entry);
      log(`CONFIRMÉ ${what}${note ? ` (${note})` : ""} https://explorer.solana.com/tx/${signature}?cluster=devnet`);
      return entry;
    }
    if (o.state === "failed" || o.state === "absent") {
      const error = o.state === "failed" ? o.error : "transaction absente de la chaîne après expiration";
      await postResult(intentId, { status: "failed", error }).catch(() => {});
      journal({ ...base, intentId, signature, status: "failed", chainChecked: true, error });
      throw new Error(`échec sur la chaîne : ${error}`);
    }
    journal({ ...base, intentId, signature, status: "unknown", error: note });
    throw new SwapUncertain(`issue inconnue (${note}), signature ${signature} à rapprocher avant de recommencer`);
  };

  try {
    await postCosign(intentId, {
      quoteId: quote.quoteId,
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
    });
  } catch (err) {
    if (err instanceof ApiError && err.code.startsWith("COSIGN_") && err.code !== "COSIGN_CHAIN_ERROR") {
      const error = `cosign_refused:${err.code}${err.body?.reason ? `:${err.body.reason}` : ""} (nothing was broadcast)`;
      await postResult(intentId, { status: "failed", error }).catch(() => {});
      journal({ ...base, intentId, signature, status: "refused", error });
      throw new SwapRefused(`refus du serveur ${err.code} : ${err.message}. Rien n'a été diffusé.`);
    }
    // Erreur réseau ou serveur : la transaction a peut-être été diffusée, on regarde la chaîne.
    log(`  co-signature sans réponse (${err.message}), vérification sur la chaîne`);
    return finish(await settle(), `co-signature sans réponse : ${err.message}`);
  }

  try {
    const r = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
    if (r.value.err) return finish({ state: "failed", error: JSON.stringify(r.value.err) });
    // Confirmée : on lit les quantités réelles ; si le RPC ne la montre pas encore, on garde l'estimation du devis.
    const o = await chainOutcome(signature, player).catch(() => null);
    return finish(o?.state === "confirmed" ? o : { state: "confirmed", deltas: null });
  } catch (err) {
    // Le 17/12, « block height exceeded » pour deux ordres qui avaient bien eu lieu : on vérifie avant de conclure.
    log(`  confirmation interrompue (${err.message.split("\n")[0].slice(0, 120)}), vérification sur la chaîne`);
    const o = await settle();
    return finish(o, o.state === "confirmed" ? "retrouvé sur la chaîne après une confirmation interrompue" : err.message.slice(0, 200));
  }
}
