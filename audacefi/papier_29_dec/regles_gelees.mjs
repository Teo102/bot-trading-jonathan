// Règles du bot AudaceFI, copiées le 29/12/2026 de lib/regles.mjs et lib/discipline.mjs, puis GELÉES pour la durée
// de l'essai : changer une règle en cours de route obligerait à repartir de zéro. Le test « règles du bot »
// compare cette copie au vrai bot et prévient quand il a changé.
export const CONFIG = Object.freeze({
  cycleSec: 300, maxPositions: 2, positionPct: 0.15, stopLoss: 0.05, trailStart: 0.06, trail: 0.04,
  takeProfitAt: 0.06, takeProfitFraction: 0.5, breakevenAt: 0.04, breakevenLock: 0.003,
  timeStopHours: 12, timeStopMinGain: 0.02, minChangeH1: 2, minChangeH6: 0, minChangeM5: -1,
  reentryCooldownMin: 1440, dailyHaltPct: 3,
});

// Filtre d'entrée. Une variation absente (NaN) ne passe pas. Filtres de liquidité et de volume non repris (voir README).
export const estCandidat = (c, cfg = CONFIG) => c.h1 >= cfg.minChangeH1 && c.h6 >= cfg.minChangeH6 && c.m5 >= cfg.minChangeM5 && c.h1 <= 100 && c.h6 <= 200;

// Sortie, même ordre de contrôle que exitDecision du bot. Met à jour pos.haut.
export function sortie(pos, p, t, cfg = CONFIG) {
  pos.haut = Math.max(pos.haut, p);
  const gain = p / pos.entree - 1, mieux = pos.haut / pos.entree - 1, repli = p / pos.haut - 1, heures = (t - pos.ouvert) / 3.6e6;
  if (gain <= -cfg.stopLoss) return { type: "stop", part: 1 };
  if (mieux >= cfg.trailStart && repli <= -cfg.trail) return { type: "suiveur", part: 1 };
  if (mieux >= cfg.breakevenAt && gain <= cfg.breakevenLock) return { type: "entree", part: 1 };
  if (heures >= cfg.timeStopHours && gain < cfg.timeStopMinGain) return { type: "temps", part: 1 };
  if (!pos.moitie && gain >= cfg.takeProfitAt) return { type: "partiel", part: cfg.takeProfitFraction };
  return { type: "garde", part: 0 };
}
