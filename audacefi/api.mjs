#!/usr/bin/env node
// Lecture seule de l'API AudaceFI (GET uniquement).
// La clé vient de audacefi/.env (jamais affichée, jamais versionnée).
// Usage : node audacefi/api.mjs /v1/me/state?category=degen
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
process.loadEnvFile(join(here, ".env"));

const KEY = process.env.AUDACEFI_API_KEY;
const BASE = (process.env.AUDACEFI_API_BASE || "https://sandbox.audacefi.app/api").replace(/\/$/, "");
const path = process.argv[2];

if (!KEY) { console.error("AUDACEFI_API_KEY vide dans audacefi/.env"); process.exit(1); }
if (!path || !path.startsWith("/v1/")) { console.error("Usage : node audacefi/api.mjs /v1/..."); process.exit(1); }
if (!BASE.startsWith("https://sandbox.")) { console.error(`Base refusée (sandbox uniquement) : ${BASE}`); process.exit(1); }

const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${KEY}` } });
const text = await res.text();
let out = text;
try { out = JSON.stringify(JSON.parse(text), null, 2); } catch {}
console.log(`HTTP ${res.status} GET ${path}`);
console.log(out.split(KEY).join("[clé masquée]"));
process.exit(res.ok ? 0 : 2);
