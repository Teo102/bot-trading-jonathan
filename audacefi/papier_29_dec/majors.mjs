// Portefeuille 2, « AudaceFi Majors » : règles gelées du bot sur SOL, cbBTC et WETH, un cycle toutes les 5 minutes.
import { ACTIFS } from "./donnees.mjs";
import { CONFIG, estCandidat, sortie } from "./regles_gelees.mjs";

export const CAPITAL = 10000;
export const JALON = 100;
export const AR = { pessimiste: 0.001, jupiter: 0.0003 }; // coûts aller-retour
export const net = (brut, ar) => (1 + brut) * (1 - ar / 2) ** 2 - 1; // la moitié du coût à l'achat, l'autre à la vente

export const nouvelEtat = () => ({ dernier: null, usdc: CAPITAL, positions: {}, pauses: {}, jour: null, haut: null, arret: null, cycles: 0, signaux: 0, sol: null, trades: [], jours: [], releve: null });

export const valeur = (e, prix) => e.usdc + Object.entries(e.positions).reduce((s, [a, p]) => s + p.qte * prix[a], 0);

function vendre(e, a, prix, t, motif, part) {
  const pos = e.positions[a], q = pos.qte * part, recu = q * prix[a] * (1 - AR.pessimiste / 2);
  const reste = pos.sorties.reduce((s, x) => s - x.part, 1);
  pos.sorties.push({ t, part: reste * part, prix: prix[a], sol: e.sol, motif });
  e.usdc += recu; pos.qte -= q; pos.recu += recu;
  if (part < 1) { pos.moitie = true; return; }
  // Résultat brut du trade, et de SOL acheté et revendu aux mêmes heures dans les mêmes proportions.
  const brut = pos.sorties.reduce((s, x) => s + x.part * x.prix, 0) / pos.entree - 1;
  const brutSol = pos.sorties.reduce((s, x) => s + x.part * x.sol, 0) / pos.sol - 1;
  e.trades.push({ n: e.trades.length + 1, actif: a, ouvert: pos.ouvert, ferme: t, mise: pos.mise, entree: pos.entree, sortie: prix[a], motif: pos.sorties.map((x) => x.motif).join("+"), brut, brutSol, pnl: pos.recu - pos.mise });
  delete e.positions[a];
  e.pauses[a] = t;
}

// Un cycle du bot à l'instant t. prix : prix par actif (absent = inconnu). vars : { m5, h1, h6 } en % par actif.
export function cycle(e, t, prix, vars, cfg = CONFIG) {
  if (prix.SOL > 0) e.sol = prix.SOL; // repère SOL : dernier prix connu si la bougie manque
  const complet = Object.keys(e.positions).every((a) => prix[a] > 0);
  const jour = new Date(t).toISOString().slice(0, 10);
  e.cycles++; e.dernier = t;
  if (complet) {
    const v = valeur(e, prix);
    if (e.jour !== jour) { e.jour = jour; e.haut = v; e.jours.push({ date: new Date(t).toISOString().slice(0, 16) + "Z", valeur: v }); }
    e.haut = Math.max(e.haut, v);
    if (v / e.haut - 1 <= -cfg.dailyHaltPct / 100) e.arret = jour;
  }
  const candidats = ACTIFS.filter((a) => prix[a] > 0 && estCandidat(vars[a], cfg));
  e.signaux += candidats.length;
  e.releve = { t, prix, vars, candidats };
  // Comme le bot : une position sans prix attend, les autres gardent leurs stops, et rien ne s'achète.
  if (e.arret === jour) { for (const a of Object.keys(e.positions)) if (prix[a] > 0) vendre(e, a, prix, t, "arret-jour", 1); return; }
  const v = complet ? valeur(e, prix) : null;
  for (const a of Object.keys(e.positions)) if (prix[a] > 0) { const d = sortie(e.positions[a], prix[a], t, cfg); if (d.part) vendre(e, a, prix, t, d.type, d.part); }
  if (!complet || !e.sol) return;
  for (const a of candidats.sort((x, y) => vars[y].h1 - vars[x].h1)) {
    if (Object.keys(e.positions).length >= cfg.maxPositions) break;
    if (e.positions[a] || t - (e.pauses[a] ?? 0) <= cfg.reentryCooldownMin * 60e3) continue;
    const mise = Math.floor(Math.min(v * cfg.positionPct, e.usdc - 1));
    if (mise < 10) break;
    e.usdc -= mise;
    e.positions[a] = { qte: (mise * (1 - AR.pessimiste / 2)) / prix[a], entree: prix[a], haut: prix[a], ouvert: t, mise, recu: 0, sol: e.sol, moitie: false, sorties: [] };
  }
}

// Variations en % sur 5 min, 1 h et 6 h. m : Map heure -> prix. Un prix manquant donne NaN, donc pas d'achat.
export const variations = (m, t) => Object.fromEntries([["m5", 5], ["h1", 60], ["h6", 360]].map(([k, min]) => [k, (m.get(t) / m.get(t - min * 60e3) - 1) * 100]));

// Statistiques, et verdict sur les 100 premiers trades seulement (pas de lecture répétée jusqu'au bon chiffre).
export function stats(trades, ar) {
  const n = trades.length;
  if (!n) return { n };
  const r = trades.map((x) => net(x.brut, ar)), d = trades.map((x, i) => r[i] - net(x.brutSol, ar));
  const moy = (x) => x.reduce((s, y) => s + y, 0) / x.length;
  const et = (x) => (n < 2 ? NaN : Math.sqrt(x.reduce((s, y) => s + (y - moy(x)) ** 2, 0) / (n - 1) / n));
  return { n, net: moy(r), errNet: et(r), ecartSol: moy(d), errSol: et(d), gagnants: r.filter((x) => x > 0).length / n, pnl: trades.reduce((s, x, i) => s + x.mise * r[i], 0), horsSol: trades.filter((x) => x.actif !== "SOL").length };
}
export function verdict(trades) {
  if (trades.length < JALON) return `en cours, ${trades.length}/${JALON} trades`;
  const s = stats(trades.slice(0, JALON), AR.pessimiste);
  return s.net > 0 && s.ecartSol > 0 ? "critère rempli : idée non éliminée, pas prouvée" : "critère non rempli : idée éliminée";
}
