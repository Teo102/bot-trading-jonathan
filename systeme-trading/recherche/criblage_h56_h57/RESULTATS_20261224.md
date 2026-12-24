# Criblage de H56 et H57, 24/12/2026

Écrit le 24/12/2026 par Claude, sur accord de Téo pour la piste 1. Résultat de recherche : aucun ordre, aucune recommandation. Le bot AudaceFI n'a pas été modifié. Critères écrits avant le calcul : `CRITERES_H56.md` et `CRITERES_H57.md`.

## H56 : momentum hebdomadaire, achats seuls (piste 1)

**Verdict : écartée au criblage.** C'est la jambe longue de STRAT-20261031-03, déjà rejetée (T9). Elle est isolée depuis les lignes exportées de E01 et E02, donc sur des données déjà lues. Univers à date, délistés compris, 238 semaines, 714 lignes, 3 jetons sur 30. Contrôle : la somme des longs de E01 redonne le chiffre officiel (+89,2 %).

| Mesure | Achats seuls, 0,10 % par échange | Achats seuls, 0,30 % | Détention du BTC |
|---|---|---|---|
| Développement (01/2021 – 06/2024) | −46 % | −64 % | +90 % |
| Validation (07/2024 – 07/2025) | −12 % | −23 % | +90 % |
| Ensemble | −53 % | −73 % | +262 % |
| Pire baisse | −95 % | −97 % | −75 % |

- Par année à 0,10 % : +592 % en 2021, puis −82 %, +68 %, −41 % et −62 % (2025 jusqu'en juillet).
- Hors 2021 : −93 %. Bêta au BTC de 1,14, alpha de −5,6 % par an (t = −0,13).
- Les critères A, B, C, D et E échouent tous.
- Lecture ajoutée après le résultat : repli en USDC quand le BTC est sous sa moyenne de 20 semaines, −92 %. Elle n'aide pas.
- Le bloc d'août 2025 à octobre 2026 n'a pas été ouvert.
- Limite : seules les règles de STRAT-03 sont lues (21 jours, 3 jetons, stop de 30 %). Une version sur les seules très grandes cryptos n'est pas testée, mais STRAT-01 (10 grandes cryptos, tendance) est déjà rejetée. D'autres variantes sur ces données seraient de la pêche.

## H57 : momentum 1 h du bot AudaceFI (pistes 2, 3 et 4)

**Verdict : aucune des 16 lectures ne passe.** Bougies de 15 minutes GeckoTerminal, 21 jetons, 13/09 au 03/12/2026. Le dernier bloc (03/12 au 24/12) reste fermé.

| Lecture | Développement | Validation | Ensemble | Coûts doublés |
|---|---|---|---|---|
| Règles actuelles, 0,30 % | −0,31 % | −1,05 % | −0,48 % | −1,07 % |
| Piste 3a, stop selon la volatilité | −0,59 % | −1,10 % | −0,71 % | −1,16 % |
| Piste 3b, tous les seuils selon la volatilité | −0,77 % | −0,09 % | −0,59 % | −1,07 % |
| Règles actuelles, coût mesuré par jeton | −0,52 % | −1,02 % | −0,64 % | −1,09 % |
| Piste 4, sans les jetons à plus de 0,35 % par échange | 0,00 % | +0,22 % | +0,06 % | −0,32 % |

Rendement net moyen par trade. La piste 2 (rien la nuit) avait donné −0,16 % la nuit du 24/12.

**Avocat du diable sur la piste 4 : affaiblie, pas validée.**
- Intervalle à 95 % : −0,71 % à +0,82 % sur 214 trades. Zéro est au milieu.
- Sans CARDS, le résultat passe à −0,20 %.
- Un seuil voisin de 0,25 % ou de 0,36 % redevient négatif.
- 95,6e centile de 1 000 tirages au hasard, mais c'est la meilleure de 16 lectures.
- Biais : le coût est celui du 24/12 appliqué à septembre. Un jeton liquide aujourd'hui est souvent un jeton qui a tenu.
- Ce qui reste crédible : plus les jetons sont chers à échanger, plus le résultat baisse (−0,49 % au seuil de 0,40 %, −0,67 % à 0,50 %).

Seule suite honnête : un portefeuille papier de plus, sans argent ni ordre, dès la saison 8. La décision revient à Téo et Jonathan.

Les bougies ne sont pas versionnées : `bt.py` attend `pools.json` et `ohlc/` à côté de lui. `h56_jambe_longue.py` se lance depuis `strategies/`.
