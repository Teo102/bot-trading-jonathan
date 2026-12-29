// Chargé avant bot.mjs pendant les tests (node --import). Remplace tout le réseau par un faux AudaceFI, un faux devnet et un
// faux marché, décrits par le scénario (variable SCENARIO, JSON). Toute autre adresse est refusée : aucun ordre réel possible.
import { appendFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

const S = JSON.parse(process.env.SCENARIO);
const evt = (type, x = {}) => appendFileSync(process.env.EVENEMENTS, JSON.stringify({ t: Date.now(), type, ...x }) + "\n");
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const devnet = (main) => S.mints.find((m) => m.mintMainnet === main).mintDevnet;
const bal = Object.fromEntries(Object.entries(S.soldes).map(([m, q]) => [m, BigInt(Math.round(q * 1e6))])); // 6 décimales partout
const intents = {};
let n = 0, signaled = false;
const sigStatus = new Set();

// Envoie le signal de veille au bot lui-même au moment choisi (S.veillePendant), une seule fois.
async function step(name) {
  if (S.veillePendant !== name || signaled) return;
  signaled = true;
  evt("veille");
  process.kill(process.pid, "SIGUSR1");
  await wait(100);
}

async function api(method, path, body) {
  if (path.startsWith("/v1/me/state")) return json({ season: { active: { id: "s-test", endsAt: S.fin } }, registrations: [{ category: "degen", walletAddress: S.joueur, seasonId: "s-test", commitments: {} }] });
  if (path.startsWith("/v1/me/allowlist")) return json({ tokens: S.mints.filter((m) => m.symbol !== "USDC").map((m) => ({ mint: m.mintMainnet, symbol: m.symbol, eligible: true })) });
  if (path === "/v1/devnet/bench") return json({ cluster: "devnet", usdcMintMainnet: S.usdc, programId: S.programme, poster: S.poster, mints: S.mints });
  if (path.startsWith("/v1/market/prices")) {
    if (S.audaceEnPanne) return json({ message: "panne" }, 503);
    return json({ prices: Object.fromEntries(Object.entries(S.prix).map(([m, p]) => [m, { status: "priced", priceUsd: p.audace }])) });
  }
  if (method !== "POST") throw new Error(`appel imprévu ${path}`);
  if (path === "/v1/swap-intents") {
    const side = body.tokenInMint === S.usdc ? "buy" : "sell";
    const id = `i${++n}`;
    intents[id] = { side, mint: side === "buy" ? body.tokenOutMint : body.tokenInMint };
    evt("intention", { id, ...intents[id] });
    if (side === "buy") await step("intention");
    return json({ intentId: id });
  }
  const [, id, what] = path.match(/^\/v1\/swap-intents\/(\w+)\/(\w+)$/);
  const it = intents[id];
  if (what === "quote") {
    it.raw = BigInt(body.amountInRaw);
    if (it.side === "buy") await step("devis");
    return json({ quoteId: `q-${id}`, kind: "bench", mintDevnet: devnet(it.mint), direction: it.side, amountInRaw: body.amountInRaw, price: String(Math.round(S.prix[it.mint].devis * 1e6)), expo: -6 });
  }
  if (what === "signature") { it.sig = body.signature; if (it.side === "buy") await step("signature"); return json({}); }
  if (what === "result") { evt("resultat", { id, side: it.side, status: body.status }); return json({}); }
  if (what === "cosign") {
    evt("diffusion", { id, side: it.side, mint: it.mint });
    if (it.side === "buy") { await step("cosign"); await wait(S.lenteurAchatMs ?? 0); }
    const px = BigInt(Math.round(S.prix[it.mint].devis * 1e6));
    if (it.side === "buy") { bal[S.usdc] -= it.raw; bal[it.mint] = (bal[it.mint] ?? 0n) + (it.raw * 1000000n) / px; }
    else { bal[it.mint] -= it.raw; bal[S.usdc] += (it.raw * px) / 1000000n; }
    sigStatus.add(it.sig);
    evt("execute", { id, side: it.side, mint: it.mint });
    return json({});
  }
  throw new Error(`appel imprévu ${method} ${path}`);
}

const ctx = { context: { slot: 1 } };
async function rpc({ id, method, params }) {
  const ok = (result) => json({ jsonrpc: "2.0", id, result });
  const human = (q) => (Number(q) / 1e6).toString();
  if (method === "getGenesisHash") return ok("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  if (method === "getParsedTokenAccountsByOwner" || method === "getTokenAccountsByOwner") {
    return ok({ ...ctx, value: Object.entries(bal).map(([m, q]) => ({ pubkey: S.poster, account: { executable: false, owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", lamports: 1, rentEpoch: 0,
      data: { program: "spl-token", space: 165, parsed: { type: "account", info: { mint: devnet(m), tokenAmount: { amount: q.toString(), decimals: 6, uiAmount: Number(q) / 1e6, uiAmountString: human(q) } } } } } })) });
  }
  if (method === "getTokenAccountBalance") { evt("coffre"); await step("coffre"); return ok({ ...ctx, value: { amount: "1000000000000000", decimals: 6, uiAmount: 1e9, uiAmountString: "1000000000" } }); }
  if (method === "getLatestBlockhash") return ok({ ...ctx, value: { blockhash: S.poster, lastValidBlockHeight: 100 } });
  if (method === "getBlockHeight") { await step("confirmation"); await wait(S.lenteurConfirmationMs ?? 0); return ok(200); } // blockhash expiré : web3.js rend la main et le bot vérifie sur la chaîne
  if (method === "getSignatureStatuses") return ok({ ...ctx, value: params[0].map((s) => (sigStatus.has(s) ? { slot: 1, confirmations: 1, err: null, confirmationStatus: "confirmed" } : null)) });
  if (method === "getTransaction") return ok(null);
  throw new Error(`RPC imprévu ${method}`);
}

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const body = opts.body ? JSON.parse(opts.body) : undefined;
  if (u.startsWith("https://sandbox.audacefi.app/api")) return api(opts.method ?? "GET", u.slice("https://sandbox.audacefi.app/api".length), body);
  if (u.startsWith("http://127.0.0.1:9")) return rpc(body);
  if (S.marcheEnPanne) throw new Error("marché en panne (test)");
  if (u.startsWith("https://api.dexscreener.com/tokens/v1/solana/")) {
    return json(u.split("/").pop().split(",").filter((m) => S.prix[m]).map((m) => ({ baseToken: { address: m, symbol: S.mints.find((x) => x.mintMainnet === m).symbol }, priceUsd: String(S.prix[m].marche),
      liquidity: { usd: 5e6 }, volume: { h1: 1e5 }, priceChange: S.prix[m].monte ? { m5: 0.5, h1: 5, h6: 5 } : { m5: 0, h1: 0, h6: 0 } })));
  }
  throw new Error(`réseau interdit pendant les tests : ${u}`);
};
