// Règles de la stratégie, partagées par le vrai bot (bot.mjs) et les portefeuilles papier (fantome.mjs).
// 21/12/2026 (revue) : avant, le fantôme avait sa propre copie des règles, qui avait divergé (arrêt du jour à -1,5 %,
// vente de moitié à +8/+10/+12 %, pas de filtre des signaux absurdes). Une seule source maintenant.
//
// makeConfig(surcharges) : réglages lus dans les variables d'environnement, puis remplacés par les surcharges
// (une variante du fantôme ne change qu'un ou deux réglages).
export function makeConfig(overrides = {}) {
  const num = (k, d) => Number(process.env[k] ?? d);
  const CONFIG = {
  cycleSec: num("BOT_CYCLE_SEC", 300),
  maxPositions: num("BOT_MAX_POSITIONS", 2),
  positionPct: num("BOT_POSITION_PCT", 0.15),
  stopLoss: num("BOT_STOP_LOSS", 0.05),
  trailStart: num("BOT_TRAIL_START", 0.06),
  trail: num("BOT_TRAIL", 0.04),
  takeProfitAt: num("BOT_TP_AT", 0.06), // vend la moitié à +6 % (16/12 : jellyjelly monté à +8,6 %, vendu entier à +3,8 %)
  takeProfitFraction: num("BOT_TP_FRACTION", 0.5),
  breakevenAt: num("BOT_BREAKEVEN_AT", 0.04), // une fois +4 % atteint, le stop remonte au prix d'entrée
  breakevenLock: num("BOT_BREAKEVEN_LOCK", 0.003), // +0,3 % pour couvrir les frais aller-retour
  timeStopHours: num("BOT_TIME_STOP_H", 12),
  timeStopMinGain: num("BOT_TIME_STOP_MIN_GAIN", 0.02),
  minLiquidityUsd: num("BOT_MIN_LIQ", 1000000),
  minVolumeH1Usd: num("BOT_MIN_VOL_H1", 25000),
  minChangeH1: num("BOT_MIN_H1", 2),
  minChangeH6: num("BOT_MIN_H6", 0),
  minChangeM5: num("BOT_MIN_M5", -1),
  reentryCooldownMin: num("BOT_COOLDOWN_MIN", 1440), // 24 h avant de racheter un jeton (13/12 : 5 rachats en saison 5, -196 USDC)
  failedEntryPauseMin: num("BOT_FAILED_ENTRY_PAUSE_MIN", 120), // pause courte après un échec d'entrée
  // 16/12 : les engagements AudaceFI (10 trades, -2 % par jour, pause après 2 jours perdants) ne comptent pas pour le
  // classement, seulement pour l'Aura et les égalités. Le bot garde ses propres freins, plus larges.
  dailyHaltPct: num("BOT_DAILY_HALT_PCT", 3), // arrêt à -3 % depuis le plus haut du jour
  maxTradesPerDay: num("BOT_MAX_TRADES", Infinity), // pas de limite (plafond de sécurité de 40 dans lib/execute.mjs)
  losingDaysPause: num("BOT_LOSING_DAYS_PAUSE", 0), // 0 = pas de pause après des jours perdants
  noEntryAfterSleepMin: num("BOT_NO_ENTRY_SLEEP_MIN", 10), // pas d'achat dans les 10 min après une demande de veille (24/12)
  noEntryHoursBeforeEnd: num("BOT_NO_ENTRY_H", 14),
  flattenHoursBeforeEnd: num("BOT_FLATTEN_H", 2),
  // Faux signaux (28/12) : pas d'achat si le prix du marché dépasse le prix AudaceFI de plus de 2 %. Actif seulement
  // après la fin de la saison 8, pour ne pas mélanger deux règles dans une même saison.
  maxMarketGap: num("BOT_MAX_MARKET_GAP", 0.02),
  marketGapFrom: process.env.BOT_MARKET_GAP_FROM ?? "2027-01-02T10:00:00Z",
  exposureFloorPct: num("BOT_EXPOSURE_FLOOR", 3),
  dustUsd: 1,
};
  return { ...CONFIG, ...overrides };
}

// Filtre d'entrée. Une variation absente ne passe pas : NaN dans le bot, mais null une fois relue dans l'instantané JSON,
// et null compte comme 0 dans une comparaison (29/12 : faux candidats dans les portefeuilles papier).
export function isCandidate(c, cfg) {
  return [c.h1, c.h6, c.m5].every(Number.isFinite)
    && c.liquidityUsd >= cfg.minLiquidityUsd && c.volumeH1 >= cfg.minVolumeH1Usd
    && c.h1 >= cfg.minChangeH1 && c.h6 >= cfg.minChangeH6 && c.m5 >= cfg.minChangeM5
    && c.m5 <= (cfg.maxChangeM5 ?? Infinity) // plafond utilisé seulement par une variante du fantôme
    // Données absurdes (17/12 : PYTH et MET à +500 000 % sur 1 h, prix GeckoTerminal faux) : écartées d'office.
    && c.h1 <= 100 && c.h6 <= 200;
}

// Écart entre le prix du marché (celui du signal) et le prix AudaceFI (agrégateur Jupiter). Un marché bien plus haut est
// le plus souvent un saut d'une seule pool, qui revient au cycle suivant : 15 des 19 signaux WBTC du 21 au 28/12.
// Renvoie { ok, gap } ; prix AudaceFI absent = pas d'achat, l'écart n'est pas vérifiable.
export const gapFilterOn = (cfg, now) => cfg.maxMarketGap < Infinity && now >= Date.parse(cfg.marketGapFrom);
export function checkMarketGap(marketUsd, audaceUsd, cfg, now) {
  if (!gapFilterOn(cfg, now)) return { ok: true, gap: null };
  if (!(marketUsd > 0) || !(audaceUsd > 0)) return { ok: false, gap: null };
  const gap = marketUsd / audaceUsd - 1;
  return { ok: gap <= cfg.maxMarketGap, gap };
}
export const gapText = (g) => (g === null ? "prix AudaceFI absent, écart avec le marché non vérifiable" : `faux signal possible, marché ${(g * 100).toFixed(1)} % au-dessus d'AudaceFI`);

// Jetons assez liquides pour être achetés, sans condition de hausse (portefeuille « hasard » du fantôme).
export const isLiquid = (c, cfg) => c.liquidityUsd >= cfg.minLiquidityUsd && c.volumeH1 >= cfg.minVolumeH1Usd
  && Number.isFinite(c.h1) && Number.isFinite(c.h6) && c.h1 <= 100 && c.h6 <= 200;

// Décision de sortie pour une position, au prix p. pos : { entry, peak, openedAt, floor, takeProfitTaken }.
// Met à jour pos.peak. canTakeProfit : faux si le budget d'échanges du jour ne permet pas la vente partielle.
// Renvoie { kind, reason, fraction } avec kind = stop | suiveur | entree | temps | partiel | garde.
export function exitDecision(pos, p, now, cfg, { canTakeProfit = true } = {}) {
  pos.peak = Math.max(pos.peak, p);
  const gain = p / pos.entry - 1;
  const best = pos.peak / pos.entry - 1;
  const fromPeak = p / pos.peak - 1;
  const hours = (now - pos.openedAt) / 3.6e6;
  const pc = (x) => (x * 100).toFixed(1);
  if (gain <= -cfg.stopLoss) return { kind: "stop", reason: `stop de perte (${pc(gain)} %)`, fraction: 1 };
  if (best >= cfg.trailStart && fromPeak <= -cfg.trail) return { kind: "suiveur", reason: `stop suiveur (${pc(fromPeak)} % depuis le plus haut, gain ${pc(gain)} %)`, fraction: 1 };
  if (!pos.floor && best >= cfg.breakevenAt && gain <= cfg.breakevenLock) return { kind: "entree", reason: `stop au prix d'entrée (plus haut ${pc(best)} %, gain ${pc(gain)} %)`, fraction: 1 };
  if (!pos.floor && hours >= cfg.timeStopHours && gain < cfg.timeStopMinGain) return { kind: "temps", reason: `sortie par le temps (${hours.toFixed(1)} h, gain ${pc(gain)} % < ${cfg.timeStopMinGain * 100} %)`, fraction: 1 };
  // Prise de profit partielle : la moitié à +6 %, le reste suit le stop suiveur.
  if (!pos.floor && !pos.takeProfitTaken && gain >= cfg.takeProfitAt && canTakeProfit) {
    return { kind: "partiel", reason: `prise de profit partielle (${cfg.takeProfitFraction * 100} % vendus à ${pc(gain)} %, seuil +${cfg.takeProfitAt * 100} %)`, fraction: cfg.takeProfitFraction };
  }
  return { kind: "garde", gain, fromPeak, fraction: 0 };
}
