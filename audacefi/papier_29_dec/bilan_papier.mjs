#!/usr/bin/env node
// Tableau de bord des deux portefeuilles papier, sans rien modifier :  node bilan_papier.mjs
import { ACTIFS } from "./donnees.mjs";
import * as V from "./vote.mjs";
import * as M from "./majors.mjs";
import { lireEtat } from "./suivi.mjs";

const e = lireEtat();
if (!e) { console.log("Aucun état : lancer d'abord  node suivi.mjs"); process.exit(1); }
const n = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d).replace(".", ",") : "–");
const pc = (x, d = 2) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${n(x * 100, d)} %` : "–");
const h = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
const g = (s, l) => String(s).padEnd(l), d = (s, l) => String(s).padStart(l);
const nom = { BTC: "cbBTC", ETH: "WETH", SOL: "SOL" };
const { prix, t } = e.cours, j = e.vote.jours.at(-1), age = (Date.now() - t) / 3.6e6;

console.log(`PORTEFEUILLES PAPIER, 0 € réel. Départ ${h(e.regles.debut)} UTC, prix Binance du ${h(t)} UTC${age > 26 ? `  /!\\ données vieilles de ${n(age, 0)} h, lancer node suivi.mjs` : ""}`);

console.log(`\n1. VOTE E, clôture du ${j.date.replace("T", " ").replace("Z", "")} UTC`);
for (const a of ACTIFS) {
  const oui = V.SIGNAUX.filter((_, i) => j.votes[a][i] === "1").map((s) => s[0]);
  console.log(`   ${g(a, 4)} ${d(n(j.prix[a]), 9)} $   score ${d(j.score[a], 2)}/14   part visée ${d(n((j.score[a] / 42) * 100), 5)} %   ${oui.join(", ") || "aucun signal acheteur"}`);
}
console.log(`   ${g("USDC", 4)} ${d("", 39)} ${d(n((1 - ACTIFS.reduce((s, a) => s + j.score[a], 0) / 42) * 100), 5)} %`);
console.log(`\n   ${g("", 24)}${d("coût mesuré", 22)}${d("coût 0,10 %", 22)}${d("frais (0,10 %)", 16)}`);
for (const [id, l] of Object.entries(V.LIGNES)) {
  const v = V.NIVEAUX.map((x) => V.valeur(e.vote.livres[id][x], prix));
  console.log(`   ${g(l.nom, 24)}${v.map((x) => d(`${n(x)}  ${d(pc(x / V.CAPITAL - 1), 9)}`, 22)).join("")}${d(n(e.vote.livres[id].pessimiste.frais), 16)}`);
}
const c = e.couts.at(-1);
console.log(`   Coût Jupiter par échange de ${c.usd} USDC, mesuré le ${c.ts.slice(0, 16).replace("T", " ")} UTC : ${ACTIFS.map((a) => `${nom[a]} ${n(c[a].cout * 100, 4)} %`).join(", ")}`);

const vE = V.valeur(e.vote.livres.voteE.pessimiste, prix), ref = V.valeur(e.vote.livres.panier48.pessimiste, prix);
const baisse = vE / Math.max(V.CAPITAL, vE, ...e.vote.jours.map((x) => x.valeurs.voteE[1])) - 1;
console.log(`   Critère d'échec : écart avec le panier à 48 % ${pc((vE - ref) / V.CAPITAL)} (jugé le 29/12/2027), baisse depuis le plus haut ${pc(baisse)} (limite -45 %)${baisse < -0.45 ? "  /!\\ LIMITE DÉPASSÉE, essai à arrêter" : ""}`);

const m = e.majors, r = m.releve, v = (x) => pc(x === null ? NaN : x / 100); // NaN devient null dans etat.json
console.log(`\n2. AUDACEFI MAJORS, ${m.trades.length}/${M.JALON} trades fermés, ${m.cycles} cycles, ${m.signaux} signaux vus`);
console.log(`   Valeur ${n(M.valeur(m, prix))} USDC (${pc(M.valeur(m, prix) / M.CAPITAL - 1)}) au coût de 0,10 % aller-retour`);
for (const a of ACTIFS) {
  const x = r.vars[a];
  console.log(`   ${g(nom[a], 6)} ${d(n(r.prix[a]), 9)} $   5 min ${d(v(x.m5), 8)}   1 h ${d(v(x.h1), 8)}   6 h ${d(v(x.h6), 8)}   ${r.candidats.includes(a) ? "CANDIDAT" : "pas de signal"}`);
}
const pos = Object.entries(m.positions);
console.log(`   Positions : ${pos.length ? pos.map(([a, p]) => `${nom[a]} depuis ${h(p.ouvert)}, ${pc(prix[a] / p.entree - 1)}${p.moitie ? ", moitié vendue" : ""}`).join(" ; ") : "aucune, tout en USDC"}`);
if (m.arret === m.jour) console.log("   Arrêt du jour actif (perte de 3 % depuis le plus haut)");
for (const [k, ar] of Object.entries(M.AR)) {
  const s = M.stats(m.trades, ar);
  if (s.n) console.log(`   À ${n(ar * 100)} % aller-retour (${k}) : net moyen ${pc(s.net, 3)} ± ${n(s.errNet * 100, 3)}, écart avec SOL aux mêmes heures ${pc(s.ecartSol, 3)} ± ${n(s.errSol * 100, 3)}, gagnants ${n(s.gagnants * 100, 0)} %, résultat ${n(s.pnl)} USDC, ${s.horsSol} trade(s) hors SOL`);
}
console.log(`   Verdict : ${M.verdict(m.trades)}`);
