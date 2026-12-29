// Tests hors ligne :  node --test   (depuis papier_29_dec/)
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIFS, CINQ_MIN, JOUR, coutDepuisDevis } from "../donnees.mjs";
import * as V from "../vote.mjs";
import * as M from "../majors.mjs";
import { CONFIG, estCandidat, sortie } from "../regles_gelees.mjs";

process.env.PAPIER_DIR = mkdtempSync(join(tmpdir(), "papier-"));
const S = await import("../suivi.mjs");
const REF = JSON.parse(readFileSync(new URL("reference_vote.json", import.meta.url)));
const proche = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} au lieu de ${b}`);

// ---------- Vote E ----------
test("les 14 signaux donnent les mêmes votes que le code Python de la recherche, tous les jours", () => {
  for (const a of ACTIFS) {
    const v = V.votes(REF[a].c);
    assert.equal(v.length, REF[a].v.length);
    v.forEach((x, i) => assert.equal(x.join(""), REF[a].v[i].toString(2).padStart(14, "0"), `${a}, jour ${i}`));
  }
});

test("le portefeuille rejoué de 2024 au 27/12/2026 retombe sur l'équité du backtest", () => {
  const T0 = Date.parse("2024-01-01"), v = Object.fromEntries(ACTIFS.map((a) => [a, V.votes(REF[a].c)]));
  const i0 = Object.fromEntries(ACTIFS.map((a) => [a, (T0 - Date.parse(REF[a].debut)) / JOUR]));
  const nb = REF.BTC.c.length - i0.BTC;
  for (const cout of [0.0005, 0.003]) {
    const e = V.nouvelEtat(), m = Object.fromEntries(ACTIFS.map((a) => [a, cout]));
    let px;
    for (let k = 0; k < nb; k++) {
      px = Object.fromEntries(ACTIFS.map((a) => [a, REF[a].c[i0[a] + k]]));
      if (k < nb - 1) V.cloture(e, T0 + (k + 1) * JOUR, px, Object.fromEntries(ACTIFS.map((a) => [a, v[a][i0[a] + k]])), m);
    }
    const l = e.livres.voteE.mesure; // le backtest vend tout le dernier jour
    const fin = V.valeur(l, px) - ACTIFS.reduce((s, a) => s + l.qte[a] * px[a] * cout, 0);
    proche(fin, REF.equite[cout], 1e-9);
  }
});

test("allocation 1/3 × score/14, reste en USDC, frais payés sur le montant échangé", () => {
  const l = V.livreVide(), px = { BTC: 50000, ETH: 2000, SOL: 50 }, c = { BTC: 0.001, ETH: 0.001, SOL: 0.001 };
  V.reequilibrer(l, { BTC: 0, ETH: 2 / 42, SOL: 14 / 42 }, px, c);
  const frais = (10000 * 16) / 42 * 0.001;
  assert.ok(Math.abs(l.frais - frais) < 0.01);
  proche(V.valeur(l, px), 10000 - l.frais);
  proche((l.qte.SOL * 50) / V.valeur(l, px), 1 / 3, 1e-6);
  proche((l.qte.ETH * 2000) / V.valeur(l, px), 2 / 42, 1e-6);
  assert.ok(V.reequilibrer(l, { BTC: 0, ETH: 2 / 42, SOL: 14 / 42 }, px, c).every((o) => o.usdc < 0.01), "déjà aux bons poids, rien à échanger au centime près");
});

test("aucun ordre quand le score ne bouge pas, sauf l'ajustement mensuel", () => {
  const e = V.nouvelEtat(), un = [1, ...Array(13).fill(0)], v = { BTC: un, ETH: un, SOL: un }, m = { BTC: 0, ETH: 0, SOL: 0 };
  V.cloture(e, Date.parse("2026-12-31"), { BTC: 100, ETH: 100, SOL: 100 }, v, m);
  const n = e.ordres.length;
  V.cloture(e, Date.parse("2027-01-01"), { BTC: 120, ETH: 90, SOL: 100 }, v, m);
  assert.equal(e.ordres.length, n);
  V.cloture(e, Date.parse("2027-01-02"), { BTC: 120, ETH: 90, SOL: 100 }, v, m);
  assert.ok(e.ordres.length > n);
});

// ---------- frais ----------
test("frais : 0,10 % et 0,03 % aller-retour, et coût tiré d'un devis Jupiter", () => {
  proche(M.net(0, 0.001), 0.9995 ** 2 - 1);
  proche(M.net(0.02, 0.0003), 1.02 * 0.99985 ** 2 - 1);
  assert.ok(M.net(0.02, 0.0003) > M.net(0.02, 0.001));
  proche(coutDepuisDevis(1500, 1500 * 0.9997 ** 2), 0.0003);
});

// ---------- AudaceFi Majors ----------
const T = Date.parse("2026-12-29T10:00:00Z"), MIN = 60e3;
const calme = { m5: 0, h1: 0, h6: 0 }, hausse = { m5: 0.1, h1: 2.5, h6: 1 };
const PX = { BTC: 100, ETH: 100, SOL: 100 }, ZERO = { BTC: calme, ETH: calme, SOL: calme };

test("entrée : 15 % du compte, 2 positions au plus, les plus fortes hausses d'abord", () => {
  const e = M.nouvelEtat();
  M.cycle(e, T, PX, { BTC: hausse, ETH: { ...hausse, h1: 4 }, SOL: { ...hausse, h1: 3 } });
  assert.deepEqual(Object.keys(e.positions).sort(), ["ETH", "SOL"]);
  assert.equal(e.positions.ETH.mise, 1500);
  assert.equal(e.usdc, 7000);
});

test("trade complet avec prise de profit partielle : brut, net, SOL aux mêmes heures, pause de 24 h", () => {
  const e = M.nouvelEtat();
  M.cycle(e, T, PX, { ...ZERO, BTC: hausse });
  M.cycle(e, T + 5 * MIN, { BTC: 107, ETH: 100, SOL: 102 }, ZERO); // moitié vendue
  assert.equal(e.trades.length, 0);
  M.cycle(e, T + 10 * MIN, { BTC: 102, ETH: 100, SOL: 104 }, ZERO); // suiveur
  const [x] = e.trades;
  assert.equal(x.motif, "partiel+suiveur");
  proche(x.brut, 0.045); proche(x.brutSol, 0.03);
  proche(x.pnl, 1500 * M.net(0.045, 0.001));
  proche(e.usdc, 10000 + x.pnl);
  M.cycle(e, T + 10 * MIN + JOUR, PX, { ...ZERO, BTC: hausse });
  assert.equal(Object.keys(e.positions).length, 0, "encore en pause à 24 h pile");
  M.cycle(e, T + 15 * MIN + JOUR, PX, { ...ZERO, BTC: hausse });
  assert.equal(Object.keys(e.positions).length, 1);
});

test("un trade sur SOL a toujours un écart nul avec SOL", () => {
  const e = M.nouvelEtat();
  M.cycle(e, T, PX, { ...ZERO, SOL: hausse });
  M.cycle(e, T + 5 * MIN, { ...PX, SOL: 94 }, ZERO);
  assert.equal(e.trades[0].motif, "stop");
  proche(e.trades[0].brut, e.trades[0].brutSol);
});

test("arrêt du jour à -3 % : tout vendu, aucun achat avant minuit UTC", () => {
  const e = M.nouvelEtat();
  M.cycle(e, T, PX, { ...ZERO, BTC: hausse, ETH: hausse });
  M.cycle(e, T + 5 * MIN, { BTC: 89, ETH: 89, SOL: 100 }, { ...ZERO, SOL: hausse });
  assert.deepEqual(e.trades.map((x) => x.motif), ["arret-jour", "arret-jour"]);
  M.cycle(e, T + 10 * MIN, PX, { ...ZERO, SOL: hausse });
  assert.equal(Object.keys(e.positions).length, 0);
  M.cycle(e, Date.parse("2026-12-30T00:00:00Z"), PX, { ...ZERO, SOL: hausse });
  assert.equal(Object.keys(e.positions).length, 1);
});

test("bougie SOL manquante : les stops de BTC restent actifs, aucun achat sans prix de la position", () => {
  const e = M.nouvelEtat();
  M.cycle(e, T, PX, { ...ZERO, BTC: hausse });
  M.cycle(e, T + 5 * MIN, { ETH: 100, SOL: 100 }, { ...ZERO, ETH: hausse });
  assert.deepEqual(Object.keys(e.positions), ["BTC"], "BTC sans prix : on garde, et on n'achète rien");
  M.cycle(e, T + 10 * MIN, { BTC: 94, ETH: 100 }, ZERO);
  assert.equal(e.trades[0].motif, "stop");
  proche(e.trades[0].brutSol, 0);
});

test("un prix manquant donne NaN, jamais un achat", () => {
  const v = M.variations(new Map([[T, 100]]), T);
  assert.ok(Number.isNaN(v.h1));
  assert.equal(estCandidat(v), false);
});

test("le verdict attend 100 trades et ne regarde que les 100 premiers", () => {
  const bon = { actif: "BTC", mise: 1500, brut: 0.01, brutSol: 0 }, mauvais = { ...bon, brut: -0.5 };
  assert.match(M.verdict(Array(99).fill(bon)), /99\/100/);
  assert.match(M.verdict(Array(100).fill(bon)), /^critère rempli/);
  assert.match(M.verdict([...Array(100).fill(bon), ...Array(50).fill(mauvais)]), /^critère rempli/);
  assert.match(M.verdict(Array(100).fill({ ...bon, brutSol: 0.02 })), /non rempli/);
});

test("règles du bot : la copie gelée décide comme lib/regles.mjs", async (t) => {
  const R = await import("../../lib/regles.mjs").catch(() => null);
  if (!R) return t.skip("lib/regles.mjs introuvable");
  const cfg = R.makeConfig(), ecarts = Object.keys(CONFIG).filter((k) => CONFIG[k] !== cfg[k]);
  if (ecarts.length) return t.skip(`le bot a changé de réglage depuis le 29/12 (${ecarts.join(", ")}), l'essai papier garde les anciens`);
  const noms = { stop: "stop", suiveur: "suiveur", entree: "entree", temps: "temps", partiel: "partiel", garde: "garde" };
  let g = 42; const alea = () => (g = (g * 16807) % 2147483647) / 2147483647, vus = {};
  for (let i = 0; i < 20000; i++) {
    const entry = 100, peak = 100 * (1 + alea() * 0.12), p = 100 * (0.92 + alea() * 0.2), ouvert = T - alea() * 24 * 3.6e6, moitie = alea() < 0.5;
    const a = R.exitDecision({ entry, peak, openedAt: ouvert, takeProfitTaken: moitie }, p, T, cfg), b = sortie({ entree: entry, haut: peak, ouvert, moitie }, p, T);
    assert.equal(b.type, noms[a.kind]); assert.equal(b.part, a.fraction); vus[b.type] = 1;
    const c = { m5: alea() * 4 - 2, h1: alea() * 6 - 1, h6: alea() * 6 - 2 };
    assert.equal(estCandidat(c), R.isCandidate({ ...c, liquidityUsd: 1e9, volumeH1: 1e9 }, cfg));
  }
  assert.equal(Object.keys(vus).length, 6, "les six décisions possibles sont couvertes");
});

// ---------- suivi complet, avec un faux Binance et un faux Jupiter ----------
test("suivi : idempotent, rattrape les jours manqués à l'identique, et une panne ne change rien", async () => {
  let maintenant, panne = false;
  const prix = (s, t) => ({ BTC: 50000, ETH: 1600, SOL: 60 })[s] * (1 + 0.05 * Math.sin(t / 2.1e7 + s.charCodeAt(0)) + 0.02 * Math.sin(t / 3.3e6));
  globalThis.fetch = async (url) => {
    const u = new URL(url), q = u.searchParams, ok = (x) => ({ ok: true, json: async () => x });
    if (panne && q.get("symbol") === "SOLUSDT") return { ok: false, status: 418 };
    if (u.pathname.endsWith("/time")) return ok({ serverTime: maintenant });
    if (u.pathname.endsWith("/quote")) return ok({ outAmount: q.get("inputMint").startsWith("EPjF") ? "1000000000" : "1499700000" });
    const pas = q.get("interval") === "1d" ? JOUR : CINQ_MIN, x = [];
    for (let t = Math.ceil(Number(q.get("startTime")) / pas) * pas; t < maintenant && x.length < 1000; t += pas) x.push([t, "0", "0", "0", String(prix(q.get("symbol").slice(0, 3), t + pas)), "0"]);
    return ok(x);
  };
  const vite = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => vite(f, ms < 15000 ? 0 : ms, ...a);
  const muet = () => {}, lire = () => readFileSync(S.ETAT, "utf8");
  try {
    maintenant = Date.parse("2026-12-29T10:07:00Z");
    await S.suivre(muet);
    const un = lire();
    await S.suivre(muet);
    assert.equal(lire(), un, "deuxième passage sans effet");
    maintenant = Date.parse("2027-01-03T08:01:00Z"); panne = true;
    await assert.rejects(S.suivre(muet));
    assert.equal(lire(), un, "panne sans effet");
    panne = false;
    const saut = await S.suivre(muet);
    // même période en passages rapprochés, en repartant du premier état
    writeFileSync(S.ETAT, un);
    let pas;
    for (const d of ["2026-12-30T00:00:01Z", "2026-12-31T13:00:00Z", "2027-01-02T00:04:00Z", "2027-01-03T08:01:00Z"]) { maintenant = Date.parse(d); pas = await S.suivre(muet); }
    assert.ok(saut.majors.trades.length > 0, "le scénario doit produire des trades");
    assert.deepEqual(pas.majors, saut.majors);
    assert.deepEqual(pas.vote, saut.vote);
    assert.equal(saut.vote.jours.length, 6);
    // une règle touchée dans le code doit bloquer le suivi
    const e = JSON.parse(lire()); e.regles.code["majors.mjs"] = "autre"; writeFileSync(S.ETAT, JSON.stringify(e));
    maintenant += CINQ_MIN;
    await assert.rejects(S.suivre(muet), /règles du code/);
    writeFileSync(S.ETAT, "{cassé");
    await assert.rejects(S.suivre(muet), /illisible/);
  } finally { globalThis.setTimeout = vite; }
  assert.ok(existsSync(join(process.env.PAPIER_DIR, "majors_trades.csv")));
});
