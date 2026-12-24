// Coût réel d'un échange sur le réseau principal, par devis Jupiter (lecture seule, aucun ordre, aucune clé).
// Aller-retour USDC -> jeton -> USDC ; coût par échange = 1 - racine(USDC revenus / USDC dépensés).
// Compris : frais de pool, écart de prix et impact. Pas compris : glissement entre devis et exécution, robots, réseau.
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function devis(from, to, amount, essais) {
  for (let i = 0; i < essais; i++) {
    const r = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${from}&outputMint=${to}&amount=${amount}&slippageBps=100`, { signal: AbortSignal.timeout(8000) });
    if (r.status === 429) { if (i + 1 < essais) await sleep(5000 * (i + 1)); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.outAmount) throw new Error(`HTTP ${r.status} ${j.error ?? ""}`);
    return j.outAmount;
  }
  throw new Error("trop de requêtes");
}

export async function swapCost(mint, usdc = 1500, { essais = 4 } = {}) {
  const qty = await devis(USDC, mint, Math.round(usdc * 1e6), essais);
  await sleep(1200);
  const back = Number(await devis(mint, USDC, qty, essais)) / 1e6;
  return 1 - Math.sqrt(back / usdc);
}
