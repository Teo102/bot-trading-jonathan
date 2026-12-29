// Données publiques en lecture seule : bougies Binance et devis Jupiter. Aucune clé, aucun ordre.
export const ACTIFS = ["BTC", "ETH", "SOL"];
export const JOUR = 864e5;
export const CINQ_MIN = 300e3;
const BINANCE = "https://data-api.binance.vision/api/v3";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const JETONS = { // jumeaux Solana : cbBTC, WETH, SOL
  BTC: ["cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", 8],
  ETH: ["7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", 8],
  SOL: ["So11111111111111111111111111111111111111112", 9],
};
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

async function lire(url, essais = 4) {
  let err;
  for (let i = 0; i < essais; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (r.ok) return await r.json();
      err = new Error(`HTTP ${r.status}`);
    } catch (e) { err = e; }
    if (i + 1 < essais) await attendre(2000 * (i + 1));
  }
  throw new Error(`${err.message} sur ${url.split("?")[0]}`);
}

export const heureServeur = async () => (await lire(`${BINANCE}/time`)).serverTime;

// Clôtures des bougies FERMÉES, de `debut` à `maintenant`. Rend [[heure de clôture, prix], …], heure ronde (ouverture + pas).
export async function clotures(actif, intervalle, debut, maintenant) {
  const pas = intervalle === "1d" ? JOUR : CINQ_MIN;
  const out = [];
  for (let t = debut; t + pas <= maintenant;) {
    const x = await lire(`${BINANCE}/klines?symbol=${actif}USDT&interval=${intervalle}&startTime=${t}&limit=1000`);
    if (!x.length) break;
    for (const k of x) if (k[0] + pas <= maintenant) out.push([k[0] + pas, Number(k[4])]);
    t = x.at(-1)[0] + pas;
    await attendre(80);
  }
  return out;
}

// Coût d'un échange de `usd` USDC : aller-retour USDC -> jeton -> USDC, coût = 1 - racine(revenu / dépensé).
// Même calcul que lib/couts.mjs. Compris : frais de pool, écart, impact. Pas compris : glissement, robots, réseau.
export const coutDepuisDevis = (depense, revenu) => 1 - Math.sqrt(revenu / depense);
export async function mesurerCouts(usd = 1500) {
  const devis = async (a, b, n) => Number((await lire(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${a}&outputMint=${b}&amount=${n}&slippageBps=50`, 3)).outAmount);
  const out = { ts: new Date().toISOString(), usd };
  for (const a of ACTIFS) {
    const [mint, dec] = JETONS[a];
    const n = await devis(USDC, mint, usd * 1e6);
    await attendre(1200);
    const retour = (await devis(mint, USDC, n)) / 1e6;
    if (!(n > 0) || !(retour > 0)) throw new Error(`devis ${a} vide`);
    out[a] = { cout: coutDepuisDevis(usd, retour), prix: usd / (n / 10 ** dec) };
    await attendre(1200);
  }
  return out;
}
