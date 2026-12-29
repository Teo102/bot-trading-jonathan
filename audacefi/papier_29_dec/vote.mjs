// Portefeuille 1, « Vote E ». Mêmes règles que recherche_29_dec/scripts (strategies.py `vote`, moteur.py `simuler`).
import { ACTIFS, JOUR } from "./donnees.mjs";

export const CAPITAL = 10000;
// 14 signaux acheteurs (1) ou non (0), lus à la clôture de 00:00 UTC.
export const SIGNAUX = [
  ["MM50", "mm", 50], ["MM100", "mm", 100], ["MM150", "mm", 150], ["MM200", "mm", 200],
  ["EMA10/50", "ema", 10, 50], ["EMA20/100", "ema", 20, 100], ["EMA50/200", "ema", 50, 200],
  ["DON20/10", "don", 20, 10], ["DON55/20", "don", 55, 20], ["DON100/50", "don", 100, 50],
  ["MOM30", "mom", 30], ["MOM60", "mom", 60], ["MOM90", "mom", 90], ["MOM180", "mom", 180],
];

const mm = (c, n, i) => { if (i < n - 1) return NaN; let s = 0; for (let j = i - n + 1; j <= i; j++) s += c[j]; return s / n; };
function ema(c, n) { // part du premier prix, valable après n jours
  const a = 2 / (n + 1), out = []; let e = c[0];
  c.forEach((x, i) => { if (i) e = a * x + (1 - a) * e; out.push(i < n - 1 ? NaN : e); });
  return out;
}
function extreme(c, n, i, f) { if (i < n - 1) return NaN; let m = c[i]; for (let j = i - n + 1; j < i; j++) m = f(m, c[j]); return m; }

// Rend, pour chaque jour, le tableau des 14 votes. c : toutes les clôtures journalières, de la plus ancienne à la plus récente.
export function votes(c) {
  const cols = SIGNAUX.map(([, type, a, b]) => {
    if (type === "mm") return c.map((x, i) => +(x > mm(c, a, i)));
    if (type === "mom") return c.map((x, i) => +(i >= a && x > c[i - a]));
    if (type === "ema") { const r = ema(c, a), l = ema(c, b); return c.map((_, i) => +(r[i] > l[i])); }
    let tenu = 0; // Donchian : achat au plus haut de a jours, sortie au plus bas de b jours, la sortie passe d'abord
    return c.map((x, i) => (tenu = x <= extreme(c, b, i, Math.min) ? 0 : x >= extreme(c, a, i, Math.max) ? 1 : tenu));
  });
  return c.map((_, i) => cols.map((col) => col[i]));
}
export const score = (v) => v.reduce((s, x) => s + x, 0);

// ---------- portefeuille ----------
export const valeur = (l, prix) => l.usdc + ACTIFS.reduce((s, a) => s + (l.qte[a] ? l.qte[a] * prix[a] : 0), 0);
export const livreVide = () => ({ usdc: CAPITAL, qte: { BTC: 0, ETH: 0, SOL: 0 }, frais: 0, echanges: 0 });

// Ramène le livre aux poids voulus. couts : coût PAR ÉCHANGE de chaque actif. Rend les ordres fictifs.
export function reequilibrer(l, poids, prix, couts) {
  const E = valeur(l, prix);
  const q = ACTIFS.map((a) => l.qte[a] * prix[a]);
  const frais = (base) => ACTIFS.map((a, i) => Math.abs(poids[a] * base - q[i]) * couts[a]);
  const net = E - frais(E).reduce((s, x) => s + x, 0);
  const k = frais(net), ordres = [];
  let investi = 0;
  ACTIFS.forEach((a, i) => {
    const cible = poids[a] * net, ecart = cible - q[i];
    investi += cible;
    if (Math.abs(ecart) > 1e-9) { ordres.push({ actif: a, sens: ecart > 0 ? "achat" : "vente", usdc: Math.abs(ecart), prix: prix[a], cout: couts[a], frais: k[i] }); l.echanges++; }
    l.qte[a] = cible / prix[a];
  });
  const total = k.reduce((s, x) => s + x, 0);
  l.frais += total;
  l.usdc = E - total - investi;
  return ordres;
}

// Lignes suivies : le vote et ses repères, tous partis au même instant et payant les mêmes coûts.
const T = 1 / 3;
export const LIGNES = {
  voteE: { nom: "Vote E", mensuel: true },
  sol: { nom: "SOL détenu", poids: { BTC: 0, ETH: 0, SOL: 1 } },
  btc: { nom: "BTC détenu", poids: { BTC: 1, ETH: 0, SOL: 0 } },
  panier: { nom: "Panier 33/33/33", poids: { BTC: T, ETH: T, SOL: T }, mensuel: true },
  panier48: { nom: "Panier investi à 48 %", poids: { BTC: 0.16, ETH: 0.16, SOL: 0.16 }, mensuel: true },
  usdc: { nom: "USDC", poids: { BTC: 0, ETH: 0, SOL: 0 } },
};
export const PESSIMISTE = 0.001; // 0,10 % par échange (frais preneur Binance au comptant), soit 0,20 % aller-retour
export const NIVEAUX = ["mesure", "pessimiste"];

export const nouvelEtat = () => ({ dernier: null, votes: null, jours: [], ordres: [],
  livres: Object.fromEntries(Object.keys(LIGNES).map((id) => [id, Object.fromEntries(NIVEAUX.map((n) => [n, livreVide()]))])) });

// Traite une clôture journalière. t : heure de clôture (00:00 UTC). v : votes par actif. mesures : coûts Jupiter par échange.
export function cloture(etat, t, prix, v, mesures) {
  const couts = { mesure: Object.fromEntries(ACTIFS.map((a) => [a, Math.max(0, mesures[a])])), pessimiste: Object.fromEntries(ACTIFS.map((a) => [a, PESSIMISTE])) };
  const s = Object.fromEntries(ACTIFS.map((a) => [a, score(v[a])]));
  const premier = etat.dernier === null;
  // Comme dans le backtest : ajustement mensuel à la clôture de la journée du 1er (donc le 2 à 00:00 UTC).
  const jour1 = new Date(t - JOUR).getUTCDate() === 1;
  const change = premier ? ACTIFS.some((a) => s[a] > 0) : ACTIFS.some((a) => s[a] !== score(etat.votes[a]));
  const date = new Date(t).toISOString().slice(0, 16) + "Z";
  for (const [id, d] of Object.entries(LIGNES)) {
    const agir = id === "voteE" ? change || jour1 : id !== "usdc" && (premier || (d.mensuel && jour1));
    if (!agir) continue;
    const poids = d.poids ?? Object.fromEntries(ACTIFS.map((a) => [a, s[a] / SIGNAUX.length / 3]));
    for (const n of NIVEAUX) for (const o of reequilibrer(etat.livres[id][n], poids, prix, couts[n])) if (id === "voteE") etat.ordres.push({ date, niveau: n, ...o });
  }
  etat.votes = v;
  etat.dernier = t;
  etat.jours.push({ date, prix, votes: Object.fromEntries(ACTIFS.map((a) => [a, v[a].join("")])), score: s,
    valeurs: Object.fromEntries(Object.keys(LIGNES).map((id) => [id, NIVEAUX.map((n) => valeur(etat.livres[id][n], prix))])) });
}
