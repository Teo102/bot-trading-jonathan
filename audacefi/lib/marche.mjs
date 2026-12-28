// Résultat aux prix du marché (28/12/2026). Les prix AudaceFI sont en retard : le bot achète après une hausse, donc
// souvent moins cher que le vrai prix. En saison 7, cet avantage valait autant que tout le gain.
//
// Prix de marché d'un ordre : médiane de l'instantané le plus proche (journal/marche.jsonl) et de ses deux voisins.
// La médiane écarte un prix faux isolé (WBTC saute de 3 à 5 % puis revient au cycle suivant).
import { readFileSync } from "node:fs";

const MAX_GAP_MS = 6 * 60e3;

export function loadMarket(file, since = "") {
  const snaps = [];
  let txt = "";
  try { txt = readFileSync(file, "utf8"); } catch { return snaps; }
  const from = since ? Date.parse(since) - 15 * 60e3 : 0;
  for (const line of txt.split("\n")) {
    if (!line) continue;
    const t = Date.parse(line.slice(7, 31)); // {"ts":"…" en tête de ligne : évite de lire tout l'historique
    if (t < from) continue;
    try { const s = JSON.parse(line); snaps.push({ t: Date.parse(s.ts), tokens: s.tokens }); } catch { /* ligne tronquée */ }
  }
  return snaps.sort((a, b) => a.t - b.t);
}

export function marketPriceAt(snaps, mint, t) {
  let best = -1;
  for (let i = 0; i < snaps.length; i++) if (best < 0 || Math.abs(snaps[i].t - t) < Math.abs(snaps[best].t - t)) best = i;
  if (best < 0 || Math.abs(snaps[best].t - t) > MAX_GAP_MS) return null;
  const c = snaps[best];
  if (!(c.tokens[mint]?.[1] > 0)) return null;
  const px = [snaps[best - 1], c, snaps[best + 1]].filter((s) => s && Math.abs(s.t - c.t) <= MAX_GAP_MS).map((s) => s.tokens[mint]?.[1]).filter((p) => p > 0).sort((a, b) => a - b);
  return px.length === 3 ? px[1] : c.tokens[mint][1];
}

// Avantage tiré du prix AudaceFI, en USDC (positif = le marché aurait donné moins). trades : { t, mint, side, priceUsd, usd }.
export function marketAdvantage(snaps, trades) {
  let usd = 0, missing = 0;
  for (const x of trades) {
    const p = marketPriceAt(snaps, x.mint, x.t);
    if (!p || !x.priceUsd) { missing++; continue; }
    usd += x.side === "buy" ? x.usd * (p / x.priceUsd - 1) : x.usd * (1 - p / x.priceUsd);
  }
  return { usd, missing, n: trades.length };
}
