# Lot 3 : protocole de lecture de STRAT-09 et STRAT-14

Écrit le 29/12/2026 par Claude, à la demande de Téo, **avant toute lecture d'une issue**. Aucun ordre, aucune clé, capital nul. Données publiques de Binance.

## 1. Ce qui est ouvert, ce qui reste fermé

| Bloc | Décision |
|---|---|
| STRAT-09, 24 week-ends du contrôle (08/05 au 13/11/2026) | **Ouvert.** Règles figées le 23/11 sans issue lue. Lecture rétrospective, hors verdict : la fiche réserve le verdict au papier en avant |
| STRAT-09, week-ends du 04/12, 11/12 et 18/12/2026 | Reconstitués à part, pour mesurer l'effet de la coupure. **Jamais versés au papier** (fiche § 6 : ni rejeu ni remplacement) |
| STRAT-14, développement (02/02 au 31/07/2026) | **Ouvert**, avec les règles proposées le 05/12. Ces règles ne sont pas figées |
| STRAT-14, validation (01/08 au 30/11/2026) et nuits de décembre | **Fermé**, quel que soit le résultat du développement. L'ouvrir demande le gel par Jonathan et Téo |

Conséquence acceptée : ces deux blocs ouverts sont consommés. Toute variante de STRAT-09 devra être jugée sur des données postérieures.

## 2. Règles rejouées, une seule version par stratégie

- **STRAT-09** : `config_week_end09.json` et les fonctions de `paper_week_end09.py`, sans modification. Écriture du signal simulée 2 min 2 s après la décision, donc entrée à la minute 3, comme sur le serveur.
- **STRAT-14** : fiche § 3 et § 9. Univers des 34 contrats du 05/12, k = 0,75, entrée à l'ouverture de 03:00 New York, sortie à 10:00, stop à 2 k σ sur la marque, 6 positions, 3 au plus dans la grappe élargie de 16 noms du § 9.3.
- **Coûts** : 0,05 % de frais par côté, glissement 0,10 % à l'entrée, 0,05 % à la sortie, 0,30 % au stop, financement réel. Aller-retour : 0,25 %, ou 0,50 % au stop. Série stressée : stop rempli à mi-chemin de l'extrême de l'heure. Coûts doublés en contrôle.
- **Témoin** : même règle sur BTC et ETH aux mêmes heures.

## 3. Mesures

1. Taille de l'écart |M|, des positions et de tous les événements, comparée au coût.
2. Part de l'écart reprise à la sortie, et pente du mouvement suivant sur M, sur **tous** les événements. Intervalle à 90 % par tirage de week-ends ou de nuits entiers.
3. Fréquence, part de gagnants, moyenne, médiane, quantiles, pire et meilleure position.
4. Réouverture : pire mouvement contraire entre l'entrée et la sortie, nombre de stops, écart entre le contrat et l'indice en séance et pendant la fermeture.
5. Unité de compte : le week-end ou la nuit (somme des positions divisée par 6), jamais la position seule.

## 4. Critères, fixés avant lecture

**Portes** (série stressée) : net > 0 ; coûts doublés > 0 ; témoin sous la moitié du net ; borne basse de l'intervalle à 90 % > 0 ; aucun contrat au-dessus de 30 % du gain ; aucune période au-dessus de 25 % (week-ends) ou 15 % (nuits).

| Mot du rapport | Condition |
|---|---|
| **Mort** | Gain brut moyen par position ≤ 0, ou borne haute de l'intervalle à 90 % du net < 0 |
| **Faible** | Brut > 0, mais au moins une porte échoue |
| **Vivant** | Toutes les portes passent |

Un « vivant » ne vaudrait pas validation, car les échantillons sont courts. Aucun statut ne change sans Jonathan et Téo.

## 5. Biais connus d'avance

- L'univers de STRAT-09 est choisi sur les volumes de septembre à novembre 2026, celui de STRAT-14 sur ceux d'octobre à décembre. Appliqués au printemps, ils regardent l'avenir : des contrats devenus liquides ensuite.
- Le glissement du printemps est inconnu. Les seuls carnets relevés datent du 19 au 23/11.
- Aucun carnet n'a été relevé à 03:00 New York un soir de semaine et conservé.
- La note de Binance Research du 22/09/2026 décrit déjà l'effet.
