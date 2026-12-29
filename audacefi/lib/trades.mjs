// Lecture du journal des ordres et reconstitution des positions (18/12/2026, d'après la revue de Jonathan).
//
// - Une ligne illisible est ignorée, elle ne fait plus disparaître tout le journal.
// - Journal absent = aucun ordre. Journal présent mais illisible (droits, disque, contenu abîmé) = erreur (29/12) : avant,
//   il passait pour vide, donc une position perdait son prix d'entrée et les ordres à l'issue inconnue disparaissaient.
// - Un ordre noté « failed » ou « unknown » puis retrouvé sur la chaîne (outils/rapprocher.mjs ou lib/execute.mjs)
//   reçoit une ligne « confirmed » avec reconciles = son intentId : c'est elle qui compte.
// - Une position n'est fermée que quand toute la quantité achetée est revendue. Avant, la première vente
//   fermait la position : CARDS (deux moitiés vendues) sortait à -695 USDC au lieu de +75.
import { readFileSync } from "node:fs";

export class JournalIllisible extends Error {}

export function readTrades(file) {
  let txt = "";
  try { txt = readFileSync(file, "utf8"); }
  catch (e) {
    if (e.code === "ENOENT") return [];
    throw new JournalIllisible(`journal des ordres illisible (${file}) : ${e.message}`);
  }
  const rows = [];
  let bad = 0;
  for (const line of txt.split("\n")) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { bad++; /* ligne tronquée : ignorée */ }
  }
  if (bad && !rows.length) throw new JournalIllisible(`journal des ordres illisible (${file}) : aucune des ${bad} ligne(s) n'est lisible`);
  return rows.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

// Ordres réellement passés : confirmés, ou retrouvés sur la chaîne après coup.
export const confirmedTrades = (rows) => rows.filter((t) => t.status === "confirmed");

// Ordres diffusés dont l'issue reste inconnue : ils peuvent avoir eu lieu. On garde la dernière ligne de chaque
// intention ; « pending » sans suite (bot arrêté en plein ordre), « unknown », ou « failed » sans vérification
// sur la chaîne (lignes d'avant le 18/12), et pas encore rapprochés.
export function uncertainTrades(rows) {
  const settled = new Set(rows.filter((t) => t.reconciles).map((t) => t.reconciles));
  const last = {};
  for (const t of rows) if (t.intentId && !t.reconciles) last[t.intentId] = t;
  return Object.values(last).filter((t) => t.signature && !settled.has(t.intentId)
    && (t.status === "pending" || t.status === "unknown" || (t.status === "failed" && !t.chainChecked)));
}

// Positions achetées puis entièrement revendues, et positions encore ouvertes.
// Chaque position : { token, tokenMainnet, buy, sells[], cost, proceeds, pnl, openedAt, closedAt }.
export function positionsFromTrades(trades) {
  const open = {};
  const closed = [];
  for (const t of trades) {
    const m = t.tokenMainnet;
    if (t.side === "buy") {
      (open[m] ??= []).push({ token: t.token, tokenMainnet: m, buy: t, sells: [], qty: t.amountOut ?? null, sold: 0, cost: t.amountIn, proceeds: 0, openedAt: t.ts });
      continue;
    }
    const p = open[m]?.[0];
    if (!p) continue;
    p.sells.push(t);
    p.sold += t.amountIn;
    p.proceeds += t.amountOut ?? 0;
    // Fermée quand la quantité vendue couvre l'achat (0,5 % de marge pour les arrondis),
    // ou dès la première vente si l'achat n'a pas de quantité connue (anciennes lignes).
    if (p.qty == null || p.sold >= p.qty * 0.995) {
      open[m].shift();
      closed.push({ ...p, pnl: p.proceeds - p.cost, closedAt: t.ts });
    }
  }
  return { closed, open: Object.values(open).flat() };
}

// Volume échangé en USDC (achats : USDC dépensés, ventes : USDC reçus).
export const volumeUsd = (trades) => trades.reduce((s, t) => s + (t.side === "buy" ? t.amountIn : t.amountOut ?? 0), 0);

// Coût réel par échange, hypothèse commune à analyse, bilan et fantôme (23/12). Mesuré à 0,30 % en moyenne pondérée
// avec outils/mesurer-couts.mjs (devis Jupiter, 1 500 USDC), valeur retenue telle quelle (décision de Téo). Glissement et robots non compris. Avant : 0,6 %.
export const REAL_COST = 0.003;
export const REAL_COST_TXT = `${(REAL_COST * 100).toFixed(2).replace(".", ",")} %`;
