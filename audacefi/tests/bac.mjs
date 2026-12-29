// Bac d'essai : copie bot.mjs et lib/ dans un dossier temporaire, avec une fausse clé d'API et un portefeuille créé pour
// l'occasion, puis lance le vrai bot.mjs --live sur un faux réseau. Ne lit ni .env, ni secrets/, ni journal/ du projet.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@solana/web3.js";

const ICI = dirname(fileURLToPath(import.meta.url));
export const SRC = process.env.AUDACEFI_SRC ?? join(ICI, ".."); // code testé
const key = () => Keypair.generate().publicKey.toBase58();

export const USDC = key(), AAA = key(), BBB = key();
export const mints = [["USDC", USDC], ["AAA", AAA], ["BBB", BBB]].map(([symbol, mintMainnet]) => ({ symbol, mintMainnet, mintDevnet: key(), decimals: 6 }));

export function lancer({ scenario = {}, etat, ordres, cycleSec = 600, avant } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "audacefi-test-")));
  cpSync(join(SRC, "bot.mjs"), join(dir, "bot.mjs"));
  cpSync(join(SRC, "lib"), join(dir, "lib"), { recursive: true });
  symlinkSync(realpathSync(join(SRC, "node_modules")), join(dir, "node_modules"));
  const J = join(dir, "journal"), bin = join(dir, "bin");
  mkdirSync(J); mkdirSync(bin);
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(join(dir, ".env"), "AUDACEFI_API_KEY=cle-factice-pour-les-tests\n");
  const w = Keypair.generate();
  writeFileSync(join(dir, "portefeuille-test.json"), JSON.stringify([...w.secretKey]));
  writeFileSync(join(bin, "osascript"), "#!/bin/sh\nexit 0\n", { mode: 0o755 }); // pas de vraie notification
  if (etat) writeFileSync(join(J, "bot-state.json"), JSON.stringify({ cooldowns: {}, exposure: { sum: 0, n: 0 }, positions: {}, ...etat }));
  if (ordres !== undefined) writeFileSync(join(J, "trades.jsonl"), ordres);
  avant?.(dir);
  const S = { joueur: w.publicKey.toBase58(), usdc: USDC, programme: key(), poster: key(), mints, fin: new Date(Date.now() + 60 * 3.6e6).toISOString(), soldes: { [USDC]: 10000 }, prix: {}, ...scenario };
  const p = spawn(process.execPath, ["--import", join(ICI, "faux-reseau.mjs"), join(dir, "bot.mjs"), "--live"], { cwd: dir, stdio: "ignore",
    env: { PATH: bin, HOME: dir, SCENARIO: JSON.stringify(S), EVENEMENTS: join(dir, "evenements.jsonl"), AUDACEFI_RPC_URL: "http://127.0.0.1:9", AUDACEFI_WALLET_PATH: join(dir, "portefeuille-test.json"), BOT_CYCLE_SEC: String(cycleSec) } });
  const lire = (f) => { try { return readFileSync(join(dir, f), "utf8"); } catch { return ""; } };
  const bot = {
    dir, J, signal: (s) => p.kill(s),
    log: () => lire("journal/bot.log"),
    evts: () => lire("evenements.jsonl").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    etat: () => JSON.parse(lire("journal/bot-state.json") || "{}"),
    veille: () => (existsSync(join(J, "veille-ok")) ? "ok" : existsSync(join(J, "veille-echec")) ? "echec" : null),
    async attendre(cond, ms = 15000) {
      const fin = Date.now() + ms;
      while (Date.now() < fin) { const r = cond(); if (r) return r; await new Promise((r) => setTimeout(r, 50)); }
      throw new Error(`condition non atteinte en ${ms} ms\n${bot.log()}`);
    },
    fermer() { p.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); },
  };
  return bot;
}
