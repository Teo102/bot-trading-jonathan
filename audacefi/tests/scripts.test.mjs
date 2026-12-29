// Bug 1 (avant-veille.sh) et bug 7 (sauvegarde_journal.sh), sur des copies des scripts dans un dossier temporaire.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SRC = process.env.AUDACEFI_SRC ?? join(import.meta.dirname, "..");
const dossier = (t) => { const d = mkdtempSync(join(tmpdir(), "audacefi-scripts-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test("bug 1 : le signal va à node, pas au premier processus qui porte la même commande", { timeout: 60000 }, async (t) => {
  const d = dossier(t), id = `essai${process.pid}`;
  mkdirSync(join(d, "journal"));
  // Copie du script qui vise un faux bot au nom unique. On vérifie avant de la lancer qu'elle ne peut pas viser le vrai.
  const txt = readFileSync(join(SRC, "outils/avant-veille.sh"), "utf8")
    .replace(/^DIR=.*$/m, `DIR="${d}"`).replace(/node (bot|fantome)(\\?)\.mjs/g, `node faux-$1-${id}$2.mjs`);
  assert.doesNotMatch(txt, /node (bot|fantome)|Bot Trading/);
  writeFileSync(join(d, "avant-veille.sh"), txt);
  const faux = (nom, temoin) => writeFileSync(join(d, nom), `import { writeFileSync } from "node:fs";
    process.on("SIGUSR1", () => writeFileSync(${JSON.stringify(join(d, "journal", temoin))}, "ok"));
    writeFileSync(${JSON.stringify(join(d, "pret-" + temoin))}, ""); setInterval(() => {}, 1000);`);
  faux(`faux-bot-${id}.mjs`, "veille-ok"); faux(`faux-fantome-${id}.mjs`, "fantome-ok");
  // Leurres lancés avant le bot, donc avec un numéro plus petit : caffeinate et un shell portant la même commande.
  const leurres = [`node faux-bot-${id}.mjs --live`, `node faux-fantome-${id}.mjs`].map((c) => spawn("/usr/bin/caffeinate", ["-i", "/bin/sh", "-c", "sleep 40; :", c], { detached: true, stdio: "ignore" }));
  t.after(() => leurres.forEach((l) => { try { process.kill(-l.pid, "SIGKILL"); } catch {} }));
  await new Promise((r) => setTimeout(r, 500));
  const bots = [[`faux-bot-${id}.mjs`, "--live"], [`faux-fantome-${id}.mjs`]].map((a) => spawn(process.execPath, a, { cwd: d, stdio: "ignore" }));
  t.after(() => bots.forEach((b) => b.kill("SIGKILL")));
  for (let i = 0; i < 100 && !(existsSync(join(d, "pret-veille-ok")) && existsSync(join(d, "pret-fantome-ok"))); i++) await new Promise((r) => setTimeout(r, 50));
  const vus = execFileSync("pgrep", ["-f", `node faux-bot-${id}.mjs --live`], { encoding: "utf8" }).trim().split("\n").map(Number);
  assert.ok(vus.length >= 3 && vus[0] !== bots[0].pid, "le piège est en place : le premier numéro n'est pas le bot");
  const t0 = Date.now();
  const r = await new Promise((res) => spawn("/bin/bash", [join(d, "avant-veille.sh")], { stdio: "ignore" }).on("exit", res));
  assert.equal(r, 0);
  assert.ok(existsSync(join(d, "journal/veille-ok")), "le bot a reçu le signal");
  assert.ok(existsSync(join(d, "journal/fantome-ok")), "les portefeuilles papier aussi");
  assert.ok(Date.now() - t0 < 10000, "confirmation reçue sans attendre 25 s");
});

test("bug 7 : sauvegarde datée et relisible, sans .env ni secrets", (t) => {
  const d = dossier(t), app = join(d, "audacefi"), home = join(d, "home");
  mkdirSync(join(app, "outils"), { recursive: true }); mkdirSync(join(app, "journal/secrets"), { recursive: true }); mkdirSync(home);
  writeFileSync(join(app, "outils/s.sh"), readFileSync(join(SRC, "outils/sauvegarde_journal.sh")));
  writeFileSync(join(app, ".env"), "SECRET"); writeFileSync(join(app, "journal/.env"), "SECRET"); writeFileSync(join(app, "journal/secrets/a.key"), "SECRET");
  writeFileSync(join(app, "journal/trades.jsonl"), '{"ts":"1"}\n');
  const run = (args = [], env = {}) => spawnSync("/bin/bash", [join(app, "outils/s.sh"), ...args], { env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: home, ...env }, encoding: "utf8" });
  const S = join(home, "Sauvegardes-AudaceFi");
  const archives = (x) => (existsSync(x) ? readdirSync(x).filter((f) => f.endsWith(".tar.gz")) : []);

  // Cloud absent : la copie locale se fait quand même, et le code de sortie signale le manque.
  const r1 = run(["--icloud"]);
  assert.equal(r1.status, 1); assert.match(r1.stderr, /iCloud Drive introuvable/);
  assert.equal(archives(S).length, 1);
  const a = join(S, archives(S)[0]);
  assert.match(a, /audacefi-journal-\d{8}-\d{6}\.tar\.gz$/);
  const liste = execFileSync("tar", ["-tzf", a], { encoding: "utf8" });
  assert.match(liste, /journal\/trades\.jsonl/); assert.doesNotMatch(liste, /\.env|secrets|\.key/);
  assert.equal(execFileSync("tar", ["-xzOf", a, "journal/trades.jsonl"], { encoding: "utf8" }), '{"ts":"1"}\n');
  execFileSync("shasum", ["-c", "EMPREINTES.txt"], { cwd: S });

  // Cloud présent.
  const ic = join(home, "Library/Mobile Documents/com~apple~CloudDocs"); mkdirSync(ic, { recursive: true });
  const autre = join(home, "autre");
  assert.equal(run(["--icloud"], { SAUVEGARDE_DEST: autre }).status, 0);
  assert.equal(archives(join(ic, "Sauvegardes-AudaceFi")).length, 1); assert.equal(archives(autre).length, 1);

  // Refus : destination dans un dépôt git, clé secrète dans le contenu, option inconnue.
  const depot = join(d, "depot"); mkdirSync(depot); execFileSync("git", ["init", "-q", depot]);
  assert.match(run([], { SAUVEGARDE_DEST: join(depot, "x") }).stderr, /dépôt git/); assert.equal(archives(join(depot, "x")).length, 0);
  writeFileSync(join(app, "journal/note.json"), JSON.stringify(Array(64).fill(12)));
  const vide = join(home, "vide");
  assert.match(run([], { SAUVEGARDE_DEST: vide }).stderr, /clé secrète/); assert.equal(archives(vide).length, 0);
  assert.equal(run(["--nimporte"]).status, 1);
});
