#!/usr/bin/env node
// Analyse détaillée de ce que fait le bot AudaceFI : trade par trade, par jour, par raison de sortie,
// par force du signal, événements de discipline, et comparaison fantôme / témoin.
// Lecture seule : lit les journaux, interroge l'API en lecture pour le classement, ne passe aucun ordre.
//
//   node audacefi/analyse.mjs                         saison en cours, rapport affiché
//   node audacefi/analyse.mjs --ecrire                idem, et copie dans journal/analyses/
//   node audacefi/analyse.mjs --dir journal/saison5 --depuis 2026-12-07   une saison archivée
//
// Sur le serveur, une tâche cron lance `--ecrire` tous les jours à 00:10 et 12:10 UTC.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, api } from "./lib/client.mjs";
import { readTrades, confirmedTrades, positionsFromTrades, uncertainTrades, REAL_COST, REAL_COST_TXT } from "./lib/trades.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const DIR = join(ROOT, opt("--dir") ?? "journal");
const ECRIRE = args.includes("--ecrire");
const COUT_REEL = REAL_COST, FRAIS_AFI = 0.001;

// Fichiers : le bot réel écrit bot.log et trades.jsonl dans journal/ ; une archive peut avoir trades-reel.jsonl.
const lire = (f) => { const p = join(DIR, f); return existsSync(p) ? readFileSync(p, "utf8") : ""; };
const jsonl = (txt) => txt.trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const botLog = lire("bot.log") || readFileSync(join(ROOT, "journal", "bot.log"), "utf8");
const tradesFile = [join(DIR, "trades.jsonl"), join(DIR, "trades-reel.jsonl")].find(existsSync);
const tousOrdres = tradesFile ? readTrades(tradesFile) : [];

let saison = null, classement = null;
try {
  const st = await api("/v1/me/state?category=degen");
  saison = st.season?.active ?? null;
  if (saison) {
    const reg = st.registrations?.find((r) => r.seasonId === saison.id);
    const div = st.placement?.degen?.division ?? reg?.divisionEntry ?? "C";
    classement = await api(`/v1/divisions/degen/${div}?season=current`).catch(() => null);
  }
} catch {}
const ARCHIVE = Boolean(opt("--dir") || opt("--depuis"));
if (ARCHIVE) { saison = null; classement = null; }
const DEPUIS = opt("--depuis") ?? saison?.startsAt ?? "";
const JUSQUA = opt("--jusqua") ?? "9999";
const dansPeriode = (ts) => ts >= DEPUIS && ts <= JUSQUA;

const L = botLog.split("\n").filter((l) => l.includes("[LIVE]") && dansPeriode(l.slice(0, 24)));
const T = confirmedTrades(tousOrdres).filter((t) => dansPeriode(t.ts));
const incertains = uncertainTrades(tousOrdres).filter((t) => dansPeriode(t.ts));

// ---------- relevés de valeur ----------
const vals = [];
for (const l of L) { const m = l.match(/^(\S+) \[LIVE\] valeur ([\d.]+) USDC.*exposition ([\d.]+) %/); if (m) vals.push({ ts: m[1], v: +m[2], expo: +m[3] }); }
const v0 = vals[0]?.v, vN = vals.at(-1)?.v;
let pic = -Infinity, mdd = 0;
for (const x of vals) { pic = Math.max(pic, x.v); mdd = Math.min(mdd, x.v / pic - 1); }

// ---------- trades fermés ----------
// Une position n'est fermée qu'une fois toute la quantité revendue (ventes partielles additionnées, 18/12).
const { closed: fermes, open: ouverts } = positionsFromTrades(T);
const entrees = [], sorties = [], gardes = {};
for (const l of L) {
  const ts = l.slice(0, 24); let m;
  if ((m = l.match(/ENTRÉE (\S+)\s+pour [\d.]+ USDC \(1 h (-?[\d.]+) %, 6 h (-?[\d.]+) %, 5 min (-?[\d.]+) %, liquidité (\d+)/))) entrees.push({ ts, sym: m[1], h1: +m[2], h6: +m[3], m5: +m[4], liq: +m[5] });
  if ((m = l.match(/SORTIE (\S+)\s+:\s+(.*)/))) sorties.push({ ts, sym: m[1], why: m[2] });
  if ((m = l.match(/garde (\S+)\s+:\s+(-?[\d.]+) % depuis l'entrée/))) (gardes[m[1]] ??= []).push([ts, +m[2]]);
}
const genre = (w = "") => /veille|arrêt du Mac/.test(w) ? "vente avant veille" : /stop de perte/.test(w) ? "stop -5 %" : /suiveur/.test(w) ? "stop suiveur" : /prix d'entrée/.test(w) ? "stop au prix d'entrée"
  : /temps/.test(w) ? "sortie à 12 h" : /fin de saison/.test(w) ? "fin de saison" : /arrêt/.test(w) ? "arrêt du jour" : "autre";
const lignes = fermes.filter((f) => f.token !== "SOL" || f.cost > 50).map((f) => {
  const sym = f.token.trim();
  const e = entrees.filter((x) => x.sym === sym && x.ts <= f.openedAt).pop();
  const x = sorties.filter((x) => x.sym === sym && x.ts <= f.closedAt).pop();
  const g = (gardes[sym] ?? []).filter(([ts]) => ts > f.openedAt && ts < f.closedAt).map((a) => a[1]);
  const reel = f.pnl - (f.cost + f.proceeds) * (COUT_REEL - FRAIS_AFI);
  return { sym, ts: f.openedAt, h: (Date.parse(f.closedAt) - Date.parse(f.openedAt)) / 3.6e6, e, best: g.length ? Math.max(...g) : null,
    worst: g.length ? Math.min(...g) : null, why: genre(x?.why) + (f.sells.length > 1 ? ` (${f.sells.length} ventes)` : ""),
    pnl: f.pnl, reel, pct: (f.pnl / f.cost) * 100 };
});
const enCours = ouverts.map((b) => b.token);

// ---------- événements ----------
const compte = (re) => L.filter((l) => re.test(l)).length;
const evts = {
  arrets: L.filter((l) => /ARRÊT DU JOUR/.test(l)).map((l) => l.slice(0, 16) + " " + l.split("ARRÊT DU JOUR : ")[1]),
  pauses: [...new Set(L.filter((l) => /pause du jour/.test(l)).map((l) => l.slice(0, 10)))],
  echecs: L.filter((l) => /échec de l'entrée|échec de la sortie|écarté : le coffre/.test(l)).map((l) => l.slice(0, 16) + " " + l.slice(l.indexOf("]") + 4).slice(0, 140)),
  incompletes: compte(/valorisation incomplète/),
  erreurs: L.filter((l) => /ERREUR/.test(l)).map((l) => l.slice(0, 16) + " " + l.slice(l.indexOf("ERREUR")).slice(0, 120)),
  budget: compte(/budget de trades du jour insuffisant/),
  sansCandidat: compte(/candidats \(0\)/),
  cycles: vals.length,
};

// ---------- sortie ----------
const out = [];
const p = (s = "") => out.push(s);
const usd = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(0)}`;
const pc = (x, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)} %`;
const somme = (a, k) => a.reduce((s, r) => s + r[k], 0);

p(`# Analyse du bot AudaceFI, ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`);
p();
p(`Période : depuis ${DEPUIS || "le début"}${saison ? ` (saison ${saison.number}, fin ${saison.endsAt.slice(0, 16).replace("T", " ")} UTC)` : ""}, ${vals.length} cycles relevés.`);
if (v0) {
  const volume = T.reduce((s, t) => s + (t.side === "buy" ? t.amountIn : t.amountOut ?? 0), 0);
  const reelTotal = vN - v0 - volume * (COUT_REEL - FRAIS_AFI);
  p(`Valeur ${v0.toFixed(2)} → ${vN.toFixed(2)} USDC, soit ${pc((vN / v0 - 1) * 100)} chez AudaceFI et ${pc((reelTotal / v0) * 100)} avec ${REAL_COST_TXT} de coûts réels par échange.`);
  p(`Plus forte baisse depuis un sommet ${pc(mdd * 100)}. ${T.length} échanges, volume ${volume.toFixed(0)} USDC (${(volume / v0).toFixed(1)} fois le capital). Exposition moyenne ${(vals.reduce((s, x) => s + x.expo, 0) / vals.length).toFixed(1)} %.`);
}
if (classement?.fullLeaderboard) {
  p();
  p(`Classement (${classement.asOf?.slice(0, 16).replace("T", " ")} UTC, ${classement.participants} joueurs, médiane ${pc(classement.medianPerf ?? 0)}) :`);
  for (const [i, r] of classement.fullLeaderboard.slice(0, 8).entries()) p(`  ${r.rank ?? i + 1}. ${r.name.padEnd(16)} ${pc(r.performance)}   baisse max ${pc(r.mdd ?? 0)}`);
}

p();
p("## Jour par jour (UTC)");
const jours = {};
for (const x of vals) { const d = x.ts.slice(0, 10); const j = (jours[d] ??= { o: x.v, c: x.v, hi: x.v, lo: x.v, ddHaut: 0 }); j.c = x.v; j.hi = Math.max(j.hi, x.v); j.lo = Math.min(j.lo, x.v); j.ddHaut = Math.min(j.ddHaut, x.v / j.hi - 1); }
for (const [d, j] of Object.entries(jours)) {
  const nT = T.filter((t) => t.ts.startsWith(d)).length;
  p(`  ${d}  ${pc((j.c / j.o - 1) * 100)}   pire baisse depuis le plus haut du jour ${pc(j.ddHaut * 100)}   ${nT} échanges${j.c < j.o ? "   (jour perdant)" : ""}`);
}

p();
p("## Trades fermés");
p("  achat (UTC)   jeton        durée   1 h    6 h    5 min  liq.   meilleur  pire   sortie                 AudaceFI  coûts réels");
for (const r of lignes) {
  p(`  ${r.ts.slice(5, 16)}  ${r.sym.padEnd(11)} ${(r.h.toFixed(1) + " h").padStart(6)} ${String(r.e?.h1 ?? "?").padStart(6)} ${String(r.e?.h6 ?? "?").padStart(6)} ${String(r.e?.m5 ?? "?").padStart(6)} ${r.e ? (r.e.liq / 1e6).toFixed(1).padStart(4) + " M" : "   ?  "} ${(r.best ?? NaN).toFixed(1).padStart(7)} ${(r.worst ?? NaN).toFixed(1).padStart(6)}   ${r.why.padEnd(22)} ${usd(r.pnl).padStart(6)} ${usd(r.reel).padStart(9)}`);
}
if (enCours.length) p(`  En cours : ${enCours.join(", ")}.`);
if (incertains.length) p(`  ALERTE : ${incertains.length} ordre(s) à l'issue inconnue, à rapprocher avec outils/rapprocher.mjs (${incertains.map((t) => t.ts.slice(5, 16) + " " + t.side + " " + t.token).join(", ")}).`);
if (lignes.length) {
  p(`  Total ${usd(somme(lignes, "pnl"))} USDC chez AudaceFI, ${usd(somme(lignes, "reel"))} avec coûts réels. Gagnants ${lignes.filter((r) => r.pnl > 0).length}/${lignes.length} (${lignes.filter((r) => r.reel > 0).length}/${lignes.length} avec coûts réels).`);
  const g = lignes.filter((r) => r.pnl > 0), pe = lignes.filter((r) => r.pnl <= 0);
  if (g.length && pe.length) p(`  Gain moyen ${usd(somme(g, "pnl") / g.length)} USDC, perte moyenne ${usd(somme(pe, "pnl") / pe.length)} USDC.`);
}

const groupe = (titre, cle) => {
  if (!lignes.length) return;
  p(); p(`## ${titre}`);
  const o = {}; for (const r of lignes) (o[cle(r)] ??= []).push(r);
  for (const [k, v] of Object.entries(o)) p(`  ${k.padEnd(26)} ${String(v.length).padStart(2)} trades   AudaceFI ${usd(somme(v, "pnl")).padStart(6)}   coûts réels ${usd(somme(v, "reel")).padStart(6)}   gagnants ${v.filter((r) => r.pnl > 0).length}`);
};
groupe("Par raison de sortie", (r) => r.why);
groupe("Par force du signal sur 1 h", (r) => !r.e ? "inconnu" : r.e.h1 < 3 ? "moins de +3 %" : r.e.h1 < 5 ? "+3 à +5 %" : "+5 % et plus");
groupe("Par mouvement sur 5 min à l'entrée", (r) => !r.e ? "inconnu" : r.e.m5 > 1 ? "pic de plus de +1 %" : "calme (+1 % ou moins)");
groupe("Par liquidité", (r) => !r.e ? "inconnu" : r.e.liq < 2e6 ? "1 à 2 M$" : r.e.liq < 5e6 ? "2 à 5 M$" : "5 M$ et plus");

p();
p("## Points à regarder");
const rendus = lignes.filter((r) => r.best >= 3 && r.pnl <= 0);
p(`  Gains rendus (monté à +3 % ou plus, fini en perte) : ${rendus.length ? rendus.map((r) => `${r.sym} (meilleur ${pc(r.best, 1)}, fin ${pc(r.pct, 1)})`).join(", ") : "aucun"}.`);
const vu = {}, rachats = [];
for (const r of lignes) { if (vu[r.sym] !== undefined) rachats.push(`${r.sym} ${usd(r.pnl)}`); vu[r.sym] = r.pnl; }
p(`  Rachats d'un jeton déjà tradé : ${rachats.length ? rachats.join(", ") : "aucun"}.`);
const rapides = lignes.filter((r) => r.why === "stop -5 %" && r.h < 1);
p(`  Stops touchés en moins d'1 h (entrée sans doute trop tardive) : ${rapides.length ? rapides.map((r) => `${r.sym} (5 min ${r.e?.m5 ?? "?"} %, 1 h ${r.e?.h1 ?? "?"} %)`).join(", ") : "aucun"}.`);
p(`  Cycles bloqués par la limite d'échanges : ${evts.budget}. Cycles sans aucun candidat : ${evts.sansCandidat}.`);
p(`  Arrêts du jour : ${evts.arrets.length ? evts.arrets.join(" ; ") : "aucun"}. Jours de pause après deux jours perdants : ${evts.pauses.length ? evts.pauses.join(", ") : "aucun"}.`);
p(`  Valorisations incomplètes : ${evts.incompletes}. Erreurs de cycle : ${evts.erreurs.length}${evts.erreurs.length ? " (dernière : " + evts.erreurs.at(-1) + ")" : ""}.`);
if (evts.echecs.length) { p("  Échecs d'échange :"); for (const e of evts.echecs.slice(-8)) p(`    ${e}`); }

// ---------- fantôme et témoin ----------
const fState = (() => { try { return JSON.parse(lire("fantome-state.json")); } catch { return null; } })();
if (fState?.comparison) {
  const c = fState.comparison;
  const ferme = (tr) => { const o = {}, r = []; for (const t of tr) { if (t.side === "buy") { (o[t.mint] ??= []).push({ left: 1 }); continue; } const b = o[t.mint]?.[0]; if (!b) continue; const fr = t.fraction ?? 1; r.push(t); if (fr >= 1 || (b.left -= fr) <= 1e-9) o[t.mint].shift(); } return r; };
  const livre = (nom, fichier, stats, etat) => {
    const tr = jsonl(lire(fichier)).filter((t) => t.ts >= c.start);
    const ventes = ferme(tr);
    const parRaison = {}; for (const v of ventes) { const k = genre(v.reason) + (v.fraction < 1 ? " (partielle)" : ""); parRaison[k] = (parRaison[k] ?? 0) + v.pnl; }
    p(`  ${nom.padEnd(28)} ${pc(((stats?.value ?? c.initial) / c.initial - 1) * 100)}   baisse max ${pc(-(stats?.maxDrawdown ?? 0) * 100)}   ${tr.length} échanges, ${Object.keys(etat?.positions ?? {}).length} positions ouvertes`);
    p(`    résultat des ventes par raison : ${Object.entries(parRaison).map(([k, v]) => `${k} ${usd(v)}`).join(", ") || "aucune vente"}`);
  };
  p();
  p(`## Fantôme et témoin (papier, ${REAL_COST_TXT} de coûts par échange, depuis ${c.start.slice(0, 16).replace("T", " ")} UTC, dernier relevé ${(c.asOf ?? "?").slice(11, 16)} UTC)`);
  livre("Témoin, 2 positions de 15 %", "temoin-trades.jsonl", c.control, fState.control);
  livre("Fantôme, 4 positions de 7,5 %", "fantome-trades.jsonl", c.phantom, fState);
  const live0 = fState.live0;
  if (live0 && vN) p(`  Bot réel sur la même période : ${pc((vN / live0.value - 1) * 100)} chez AudaceFI.`);
}

const texte = out.join("\n");
console.log(texte);
if (ECRIRE) {
  const d = join(ROOT, "journal", "analyses");
  mkdirSync(d, { recursive: true });
  const f = join(d, `analyse-${new Date().toISOString().slice(0, 13).replace("T", "-")}h.md`);
  writeFileSync(f, texte + "\n");
  console.error(`écrit dans ${f}`);
}
