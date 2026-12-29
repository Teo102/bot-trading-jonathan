// Accès à l'API AudaceFI (bac à sable uniquement). La clé vient de audacefi/.env.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
process.loadEnvFile(join(ROOT, ".env"));

const KEY = process.env.AUDACEFI_API_KEY;
const BASE = (process.env.AUDACEFI_API_BASE || "https://sandbox.audacefi.app/api").replace(/\/$/, "");

if (!KEY) throw new Error("AUDACEFI_API_KEY vide dans audacefi/.env");
// Adresse exacte du bac à sable (18/12 : avant, un simple préfixe « https://sandbox. » suffisait).
const SANDBOX = "https://sandbox.audacefi.app/api";
if (BASE !== SANDBOX) throw new Error(`Base refusée (bac à sable uniquement, ${SANDBOX}) : ${BASE}`);

export class ApiError extends Error {
  constructor(status, body, path) {
    super(`${status} ${path} ${body?.code ?? ""} ${body?.message ?? ""}`.trim());
    this.status = status;
    this.code = body?.code ?? "";
    this.body = body;
  }
}

// Délai maximum d'un appel (24/12) : sans lui, une connexion morte bloquait le cycle, donc les stops, sans limite.
// Un envoi (POST) a plus de temps : l'ordre peut déjà être parti, et lib/execute.mjs vérifie alors la chaîne.
export const READ_TIMEOUT_MS = 10000;
export const POST_TIMEOUT_MS = 30000;

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(method === "GET" ? READ_TIMEOUT_MS : POST_TIMEOUT_MS),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { message: text.slice(0, 300) }; }
  if (!res.ok) throw new ApiError(res.status, json, `${method} ${path}`);
  return json;
}

export const getState = (category) => api(`/v1/me/state?category=${category}`);
export const getAllowlist = (category) => api(`/v1/me/allowlist?category=${category}`);
export const getBench = () => api("/v1/devnet/bench");

// Les cinq appels de l'exécution, dans l'ordre (repris du site).
export const postSwapIntent = (b) => api("/v1/swap-intents", { method: "POST", body: b });
export const postQuote = (id, amountInRaw) => api(`/v1/swap-intents/${id}/quote`, { method: "POST", body: { amountInRaw } });
export const postSignature = (id, signature) => api(`/v1/swap-intents/${id}/signature`, { method: "POST", body: { signature } });
export const postCosign = (id, b) => api(`/v1/swap-intents/${id}/cosign`, { method: "POST", body: b });
export const postResult = (id, b) => api(`/v1/swap-intents/${id}/result`, { method: "POST", body: b });
