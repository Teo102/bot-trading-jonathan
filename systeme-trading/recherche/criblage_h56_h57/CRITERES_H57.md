Écrit AVANT toute lecture de rendement (24/12/2026).
Données : bougies 15 min GeckoTerminal, 90 j max, jetons de l'univers S7 ayant eu >= 1 M$ de liquidité. Découpage par temps : dev 60 %, validation 20 %, hors échantillon 20 % (NON OUVERT, laissé à Téo et Jonathan).
Variantes (nombre fixé : 12) : base ; sommeil (vend 23:30 UTC, reprise 08:30) ; h1>=2,5 ; h1>=4 ; vol1h>=100k ; sans TP partiel ; stop suiveur large (8/6) ; time-stop 24 h ;
 regime (SOL h6>0) ; regime24 (SOL > SOL 24h avant) ; momentum 24 h (rang r24, r24>=5 %, tenue 24 h, stop -8 %) ; retour à la moyenne (h1<=-4 % et r24>0, mêmes sorties).
Contrôle : 200 tirages au hasard aux mêmes instants que base.
Critère pour retenir une variante à étudier : net moyen/trade > 0 à 0,30 % en dev ET en validation, > 0 à 0,60 % sur l'ensemble, > 95e centile du hasard, n >= 100 (dev+val).

AJOUT du 24/12/2026, écrit AVANT le calcul (pistes 3 et 4). Mêmes blocs, déjà lus par 12 variantes : ces essais portent le total à 16 et ne peuvent qu'éliminer. Dernier bloc toujours fermé.
s(jeton) = écart-type des rendements 1 h sur les 7 derniers jours x racine(12), borné entre 2 % et 12 % ; connu à l'instant de l'achat.
 P3a : stop = s, le reste inchangé. P3b : stop = s et tous les autres seuils (suiveur, vente partielle, retour à l'entrée) multipliés par s/5 %.
 P4a : règles actuelles avec le coût mesuré de chaque jeton au lieu de 0,30 %. P4b : P4a sans les jetons à plus de 0,35 % par échange.
Critère inchangé : net > 0 en dev ET en validation, > 0 à coûts doublés, > 95e centile du hasard, n >= 100.
Limite connue d'avance : le coût de P4 est celui de décembre appliqué à septembre-décembre.
