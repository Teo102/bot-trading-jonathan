// Bugs 5 et 6 : règles d'entrée relues dans l'instantané JSON, et lecture du journal des ordres.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.AUDACEFI_SRC ?? join(import.meta.dirname, "..");
const { makeConfig, isCandidate, isLiquid } = await import(pathToFileURL(join(SRC, "lib/regles.mjs")));
const { readTrades } = await import(pathToFileURL(join(SRC, "lib/trades.mjs")));
const cfg = makeConfig();
const jeton = { liquidityUsd: 5e6, volumeH1: 1e5, m5: 0.5, h1: 5, h6: 5 };
const relu = (c) => JSON.parse(JSON.stringify(c)); // ce que lit fantome.mjs : NaN est devenu null

test("bug 5 : une variation absente est refusée en papier comme en réel", () => {
  assert.equal(isCandidate(jeton, cfg), true);
  assert.equal(isCandidate(relu(jeton), cfg), true);
  for (const k of ["m5", "h1", "h6"]) {
    const c = { ...jeton, [k]: NaN };
    assert.equal(isCandidate(c, cfg), false, `réel, ${k} absent`);
    assert.equal(isCandidate(relu(c), cfg), false, `papier, ${k} absent`);
  }
  assert.equal(isLiquid(relu({ ...jeton, h6: NaN }), cfg), isLiquid({ ...jeton, h6: NaN }, cfg));
});

test("bug 5 : seuils inchangés, une vraie variation de 0 % passe toujours", () => {
  assert.equal(isCandidate({ ...jeton, m5: 0, h6: 0, h1: 2 }, cfg), true);
  assert.equal(isCandidate({ ...jeton, m5: -1 }, cfg), true);
  assert.equal(isCandidate({ ...jeton, m5: -1.01 }, cfg), false);
  assert.equal(isCandidate({ ...jeton, h1: 1.99 }, cfg), false);
  assert.equal(isCandidate({ ...jeton, h1: 100.1 }, cfg), false);
  assert.equal(isLiquid({ ...jeton, h1: -3, m5: NaN }, cfg), true);
});

test("bug 6 : journal absent = vide, journal illisible = erreur", (t) => {
  const d = mkdtempSync(join(tmpdir(), "audacefi-lecture-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const f = join(d, "trades.jsonl");
  assert.deepEqual(readTrades(f), []);
  writeFileSync(f, "");
  assert.deepEqual(readTrades(f), []);
  writeFileSync(f, '{"ts":"2","a":1}\n{"ts":"1","a":2}\n{"ts":"3","tronq');
  assert.deepEqual(readTrades(f).map((r) => r.ts), ["1", "2"]);
  writeFileSync(f, "\u0000\u0000\u0000\nabc\n");
  assert.throws(() => readTrades(f), /illisible/);
  writeFileSync(f, '{"ts":"1"}\n'); chmodSync(f, 0o000);
  assert.throws(() => readTrades(f), /illisible/);
});
