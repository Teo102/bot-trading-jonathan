// Données de marché pour le bot fantôme (copie des fonctions de bot.mjs, pour ne pas toucher au bot réel).
// DexScreener d'abord ; s'il refuse (le serveur Scaleway reçoit un 403), GeckoTerminal.
import { api } from "./client.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeMarket(log) {
  let dexBlocked = process.env.BOT_MARKET === "gecko";

  async function gecko(mints) {
    const out = {};
    for (let i = 0; i < mints.length; i += 30) {
      if (i > 0) await sleep(6000);
      const chunk = mints.slice(i, i + 30);
      const url = `https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/${chunk.join(",")}?include=top_pools`;
      let res;
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await fetch(url, { headers: { Accept: "application/json" } });
        if (res.status !== 429) break;
        await sleep(20000 * (attempt + 1));
      }
      if (!res.ok) throw new Error(`GeckoTerminal HTTP ${res.status}`);
      const j = await res.json();
      const pools = Object.fromEntries((j.included ?? []).filter((p) => p.type === "pool").map((p) => [p.id, p]));
      for (const t of j.data ?? []) {
        const a = t.attributes.address;
        if (!chunk.includes(a)) continue;
        const own = (t.relationships?.top_pools?.data ?? []).map((r) => pools[r.id])
          .filter((p) => p && p.relationships.base_token.data.id === `solana_${a}`)
          .sort((x, y) => Number(y.attributes.reserve_in_usd) - Number(x.attributes.reserve_in_usd))[0];
        const chg = own?.attributes.price_change_percentage ?? {};
        out[a] = {
          symbol: t.attributes.symbol,
          priceUsd: Number(t.attributes.price_usd),
          liquidityUsd: own ? Number(own.attributes.reserve_in_usd) : 0,
          volumeH1: own ? Number(own.attributes.volume_usd?.h1 ?? 0) : 0,
          m5: Number(chg.m5 ?? 0),
          h1: Number(chg.h1 ?? 0),
          h6: Number(chg.h6 ?? 0),
        };
      }
    }
    return out;
  }

  async function dex(mints) {
    const out = {};
    for (let i = 0; i < mints.length; i += 30) {
      const chunk = mints.slice(i, i + 30);
      const res = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${chunk.join(",")}`);
      if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}`);
      for (const p of await res.json()) {
        const a = p.baseToken?.address;
        if (!chunk.includes(a)) continue;
        if (!out[a] || (p.liquidity?.usd ?? 0) > (out[a].liquidityUsd ?? 0)) {
          out[a] = {
            symbol: p.baseToken.symbol,
            priceUsd: Number(p.priceUsd),
            liquidityUsd: p.liquidity?.usd ?? 0,
            volumeH1: p.volume?.h1 ?? 0,
            m5: p.priceChange?.m5 ?? 0,
            h1: p.priceChange?.h1 ?? 0,
            h6: p.priceChange?.h6 ?? 0,
          };
        }
      }
    }
    return out;
  }

  async function marketData(mints) {
    if (!dexBlocked) {
      try { return await dex(mints); }
      catch (e) { dexBlocked = true; log(`DexScreener indisponible (${e.message}), passage à GeckoTerminal`); }
    }
    return gecko(mints);
  }

  // Prix AudaceFI (Jupiter), ceux des exécutions et du classement.
  async function audacePrices(mints) {
    if (!mints.length) return {};
    try {
      const r = await api(`/v1/market/prices?mints=${mints.join(",")}`);
      const out = {};
      for (const [m, p] of Object.entries(r.prices ?? {})) if (p.status === "priced" && p.priceUsd > 0) out[m] = p.priceUsd;
      return out;
    } catch (e) { log(`  prix AudaceFI indisponibles (${e.message}), repli sur le marché`); return {}; }
  }

  return { marketData, audacePrices };
}
