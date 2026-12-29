#!/usr/bin/env node
// Met à jour les deux portefeuilles papier. Une commande, à relancer quand on veut :  node suivi.mjs
// Aucun ordre, aucune clé, 0 € réel. Les bougies manquées depuis le dernier passage sont rejouées dans l'ordre.
// L'état complet est dans journal_papier/etat.json ; les CSV en sont recalculés à chaque passage.
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIFS, CINQ_MIN, JOUR, clotures, heureServeur, mesurerCouts } from "./donnees.mjs";
import * as V from "./vote.mjs";
import * as M from "./majors.mjs";
import { CONFIG } from "./regles_gelees.mjs";

const DEBUT = Date.parse("2026-12-29T00:00:00Z");
// Devis Jupiter du 28/12/2026 à 23:09 UTC (recherche_29_dec/resultats/couts_dex.txt), utilisés si Jupiter ne répond pas.
const COUTS_28_12 = { ts: "2026-12-28T23:09:31.192Z", usd: 1500, BTC: { cout: 0.000132, prix: 48690.74 }, ETH: { cout: 0.000137, prix: 1559.86 }, SOL: { cout: 0.00003, prix: 59.59 } };
// Empreinte du code qui décide et qui juge. Le moindre changement dans ces trois fichiers bloque le suivi.
const ICI = dirname(fileURLToPath(import.meta.url));
export const empreinte = (dossier = ICI) => Object.fromEntries(["regles_gelees.mjs", "majors.mjs", "vote.mjs"].map((f) => [f, createHash("sha256").update(readFileSync(join(dossier, f))).digest("hex")]));
const REGLES = { debut: DEBUT, majors: CONFIG, jalon: M.JALON, code: empreinte() };

export const DOSSIER = process.env.PAPIER_DIR ?? join(ICI, "journal_papier");
export const ETAT = join(DOSSIER, "etat.json");

// Un état illisible arrête tout : repartir de zéro effacerait l'essai sans prévenir.
export function lireEtat() {
  if (!existsSync(ETAT)) {
    if (existsSync(ETAT + ".bak")) throw new Error("etat.json absent mais etat.json.bak présent : restaurer la copie avant de relancer");
    return null;
  }
  try { return JSON.parse(readFileSync(ETAT, "utf8")); }
  catch (e) { throw new Error(`etat.json illisible (${e.message}) : restaurer etat.json.bak ou la version git`); }
}
const ecrire = (f, txt) => { writeFileSync(f + ".tmp", txt); renameSync(f + ".tmp", f); };
const iso = (t) => new Date(t).toISOString().slice(0, 16) + "Z";

function verrou() {
  const f = join(DOSSIER, "verrou");
  for (let i = 0; i < 2; i++) {
    try { const fd = openSync(f, "wx"); writeFileSync(fd, String(process.pid)); closeSync(fd); return () => unlinkSync(f); }
    catch (e) {
      if (e.code !== "EEXIST") throw e;
      const pid = Number(readFileSync(f, "utf8"));
      let vivant = false;
      try { process.kill(pid, 0); vivant = pid > 0; } catch { /* processus disparu */ }
      if (vivant) throw new Error(`un autre suivi tourne déjà (processus ${pid})`);
      unlinkSync(f);
    }
  }
  throw new Error("verrou impossible à prendre");
}

function csv(nom, tete, lignes) { ecrire(join(DOSSIER, nom), [tete, ...lignes].map((l) => l.join(",")).join("\n") + "\n"); }
function ecrireCsv(e) {
  const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "");
  csv("vote_scores.csv", ["cloture_utc", "actif", "prix", "score", ...V.SIGNAUX.map((s) => s[0])],
    e.vote.jours.flatMap((j) => ACTIFS.map((a) => [j.date, a, j.prix[a], j.score[a], ...j.votes[a]])));
  csv("vote_ordres.csv", ["cloture_utc", "niveau_cout", "actif", "sens", "usdc", "prix", "cout_par_echange_pct", "frais_usdc"],
    e.vote.ordres.map((o) => [o.date, o.niveau, o.actif, o.sens, f(o.usdc), o.prix, f(o.cout * 100, 4), f(o.frais, 4)]));
  const ids = Object.keys(V.LIGNES), maj = Object.fromEntries(e.majors.jours.map((j) => [j.date, j.valeur]));
  csv("valeurs.csv", ["date_utc", ...ids.flatMap((id) => V.NIVEAUX.map((n) => `${id}_${n}`)), "majors_0.10pct_ar"],
    e.vote.jours.map((j) => [j.date, ...ids.flatMap((id) => j.valeurs[id].map((x) => f(x))), f(maj[j.date])]));
  csv("majors_trades.csv", ["n", "actif", "ouvert_utc", "ferme_utc", "mise_usdc", "entree", "sortie", "motif", "brut_pct", "net_0.10_ar_pct", "net_0.03_ar_pct", "sol_memes_heures_net_0.10_pct"],
    e.majors.trades.map((x) => [x.n, x.actif, iso(x.ouvert), iso(x.ferme), x.mise, x.entree, x.sortie, x.motif, ...[x.brut, M.net(x.brut, M.AR.pessimiste), M.net(x.brut, M.AR.jupiter), M.net(x.brutSol, M.AR.pessimiste)].map((y) => f(y * 100, 3))]));
  csv("couts_jupiter.csv", ["mesure_utc", "actif", "taille_usdc", "cout_par_echange_pct", "prix_paye_usdc"],
    e.couts.flatMap((c) => ACTIFS.map((a) => [c.ts, a, c.usd, f(c[a].cout * 100, 4), f(c[a].prix, 4)])));
}

export async function suivre(log = console.log) {
  const e = lireEtat() ?? { regles: REGLES, vote: V.nouvelEtat(), majors: M.nouvelEtat(), couts: [], cours: null };
  if (JSON.stringify(e.regles) !== JSON.stringify(JSON.parse(JSON.stringify(REGLES)))) throw new Error("les règles du code ne sont plus celles de l'essai en cours : une règle changée demande un nouveau portefeuille");
  const maintenant = await heureServeur();
  const fin5 = Math.floor(maintenant / CINQ_MIN) * CINQ_MIN, finJour = Math.floor(maintenant / JOUR) * JOUR;
  if (e.majors.dernier >= fin5) { log(`déjà à jour (${iso(e.majors.dernier)})`); return e; }

  // 1. Tout télécharger et contrôler avant de toucher à l'état : une panne en route ne laisse rien à moitié fait.
  const de5 = e.majors.dernier === null ? DEBUT : e.majors.dernier + CINQ_MIN;
  const p5 = {};
  for (const a of ACTIFS) p5[a] = new Map(await clotures(a, "5m", de5 - 6 * 3.6e6 - CINQ_MIN, maintenant));
  // Dernière bougie commune aux trois actifs. Si l'une est en retard chez Binance, la suite attendra le prochain passage.
  const jusqua = Math.min(...ACTIFS.map((a) => [...p5[a].keys()].at(-1) ?? 0));
  if (jusqua < de5) { log("pas encore de nouvelle bougie commune aux trois actifs"); return e; }

  const deJour = e.vote.dernier === null ? DEBUT : e.vote.dernier + JOUR;
  let histo = null;
  if (deJour <= finJour) {
    histo = {};
    for (const a of ACTIFS) {
      const x = await clotures(a, "1d", Date.parse(a === "SOL" ? "2020-08-01" : "2017-08-01"), maintenant);
      if (x.at(-1)?.[0] !== finJour) throw new Error(`clôture journalière de ${a} pas encore disponible`);
      for (let i = 1; i < x.length; i++) if (x[i][0] - x[i - 1][0] !== JOUR) throw new Error(`jour manquant dans l'historique de ${a} après ${iso(x[i - 1][0])}`);
      histo[a] = { t: x.map((k) => k[0]), c: x.map((k) => k[1]) };
      histo[a].v = V.votes(histo[a].c);
    }
  }

  // 2. Coût Jupiter, une mesure par jour UTC. En cas d'échec, la dernière mesure connue sert.
  const jour = new Date(maintenant).toISOString().slice(0, 10);
  if (e.couts.at(-1)?.ts.slice(0, 10) !== jour) {
    try { e.couts.push(await mesurerCouts()); }
    catch (err) { log(`devis Jupiter indisponibles (${err.message}), dernière mesure connue utilisée`); if (!e.couts.length) e.couts.push(COUTS_28_12); }
  }
  const mesures = Object.fromEntries(ACTIFS.map((a) => [a, e.couts.at(-1)[a].cout]));

  // 3. Rejouer ce qui manque.
  let jours = 0, cycles = 0; const avant = e.majors.trades.length;
  if (histo) for (let t = deJour; t <= finJour; t += JOUR) {
    const i = Object.fromEntries(ACTIFS.map((a) => [a, histo[a].t.indexOf(t)]));
    V.cloture(e.vote, t, Object.fromEntries(ACTIFS.map((a) => [a, histo[a].c[i[a]]])), Object.fromEntries(ACTIFS.map((a) => [a, histo[a].v[i[a]]])), mesures);
    jours++;
  }
  for (let t = de5; t <= jusqua; t += CINQ_MIN) {
    M.cycle(e.majors, t, Object.fromEntries(ACTIFS.map((a) => [a, p5[a].get(t)])), Object.fromEntries(ACTIFS.map((a) => [a, M.variations(p5[a], t)])));
    cycles++;
  }
  e.cours = { t: jusqua, prix: Object.fromEntries(ACTIFS.map((a) => [a, p5[a].get(jusqua)])) };

  // 4. Écrire.
  if (existsSync(ETAT)) copyFileSync(ETAT, ETAT + ".bak");
  ecrire(ETAT, JSON.stringify(e, null, 1));
  ecrireCsv(e);
  const s = e.vote.jours.at(-1).score;
  const msg = `à jour au ${iso(jusqua)} : ${jours} clôture(s), ${cycles} cycle(s) de 5 min, ${e.majors.trades.length - avant} trade(s) fermé(s) | votes BTC ${s.BTC}/14, ETH ${s.ETH}/14, SOL ${s.SOL}/14 | majors ${e.majors.trades.length}/${M.JALON} trades`;
  appendFileSync(join(DOSSIER, "suivi.log"), `${new Date().toISOString()} ${msg}\n`);
  log(msg);
  return e;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(DOSSIER, { recursive: true });
  let lacher;
  try { lacher = verrou(); await suivre(); }
  catch (e) { console.error(`ÉCHEC du suivi, à relancer (aucun doublon possible) : ${e.message}`); process.exitCode = 1; }
  finally { lacher?.(); }
}
