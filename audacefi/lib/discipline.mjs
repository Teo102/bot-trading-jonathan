// Suivi de la journée comme AudaceFI le mesure, partagé par bot.mjs et fantome.mjs (ajouté le 13/12/2026).
//
// - La perte du jour se mesure depuis le PLUS HAUT de la journée UTC, pas depuis minuit : le 11/12, le compte
//   est monté à 10 064 USDC à 03:06 puis descendu à 9 801 (-2,6 %), et AudaceFI a compté l'engagement de -2 %
//   comme rompu alors que le bot, qui mesurait depuis minuit, ne voyait que -1,96 %.
// - Après deux jours perdants consécutifs dans la même saison, le jour suivant est en pause (engagement
//   « cooldownAfterLosingDays » du profil Conservative) : pas de nouvelle entrée, les sorties restent permises.

// À appeler une fois par cycle, seulement quand la valeur est complète.
export function updateDay(st, { value, day, seasonId }) {
  if (!Number.isFinite(value)) return;
  if (st.day !== day) {
    if (st.day && Number.isFinite(st.dayStartValue) && Number.isFinite(st.lastValue)) {
      st.dayHistory = [...(st.dayHistory ?? []), { day: st.day, seasonId: st.daySeasonId ?? null, start: st.dayStartValue, end: st.lastValue }].slice(-10);
    }
    st.day = day;
    st.dayStartValue = value;
    st.dayHigh = value;
    st.daySeasonId = seasonId;
  }
  st.dayHigh = Math.max(st.dayHigh ?? value, value);
  st.lastValue = value;
}

// Baisse depuis le plus haut du jour, en % (négatif ou nul).
export const drawdownFromDayHighPct = (st, value) => (st.dayHigh ? (value / st.dayHigh - 1) * 100 : 0);

// Vrai si les `n` jours précédant `day` (consécutifs, même saison) ont tous fini sous leur valeur d'ouverture.
export function losingDayPause(st, day, seasonId, n = 2) {
  if (!n) return false;
  const hist = (st.dayHistory ?? []).filter((d) => d.seasonId === seasonId);
  const last = hist.slice(-n);
  if (last.length < n || !last.every((d) => d.end < d.start)) return false;
  const expected = Array.from({ length: n }, (_, i) => new Date(Date.parse(day) - (n - i) * 864e5).toISOString().slice(0, 10));
  return last.map((d) => d.day).join() === expected.join();
}
