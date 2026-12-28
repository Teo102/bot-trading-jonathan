# Protocole des backtests du 29/12/2026

Écrit avant tout calcul de rendement de cette nuit (28/12/2026, vers 23:10 UTC). Demande de Téo : chercher une stratégie qui bat SOL détenu, nette de frais. Aucun ordre, aucune clé, bot non touché.

## 1. Contamination déclarée

- Le hors échantillon n'est **pas aveugle**. L'histoire de BTC, ETH et SOL jusqu'à l'automne 2026 est connue, et les journaux du projet disent que SOL vaut environ 59 $ fin décembre 2026, donc moins qu'au début de 2024. **Rester en USDC bat donc déjà SOL sur ce bloc.** Battre SOL ne suffit pas : il faut aussi battre les liquidités et un calendrier tiré au hasard à exposition égale.
- La tendance sur grandes cryptos a déjà été rejetée une fois (STRAT-20261031-01, 10 perpétuels, blocs lus jusqu'au 31/10/2026). Les essais de cette nuit sont de la même famille. Ils peuvent éliminer ou proposer un papier, jamais valider pour de l'argent réel.
- Seules les données après le 31/10/2026 sont neuves pour la tendance (58 jours). Elles sont publiées à part, sans verdict.
- Blocs réservés **non utilisés** : H57 (03/12 au 24/12/2026, règles du bot), H56 et H38 (alts, août 2025 à octobre 2026). H37 (pilotage par la volatilité, 2024 à 2026) n'est pas retestée. Mais ses prix BTC et ETH servent ici : ce bloc est consommé pour toute stratégie de calendrier sur BTC et ETH.
- SOL est choisi parce qu'il a survécu (biais du survivant). Les résultats de SOL avant 2024 en profitent.

## 2. Données

Binance, bougies journalières au comptant (UTC) de BTCUSDT et ETHUSDT depuis le 17/08/2017 et de SOLUSDT depuis le 11/08/2020, jusqu'au 27/12/2026 (dernier jour clos au moment d'écrire, étendu au 28/12 s'il est clos). Financement des perpétuels BTC, ETH et SOL. Bougies de 15 min de BTC, ETH et SOL pour la transposition des règles du bot, **coupées au 02/12/2026**.

## 3. Découpage

| Bloc | Dates | Usage |
|---|---|---|
| Échantillon (IS) | 01/03/2021 → 31/12/2023 pour le panier et SOL (chauffe des indicateurs avant) ; 01/06/2018 → 31/12/2023 pour BTC et ETH seuls | Choix |
| Hors échantillon (OOS) | 01/01/2024 → fin | Lecture unique, aucun retour en arrière |
| Glissant (WF) | Réglage rechoisi chaque 1er janvier sur le passé, joué l'année suivante, 2022 → 2026 | Contrôle |

## 4. Mécanique

Décision à la clôture de 00:00 UTC, position tenue à partir de là. Achats seuls et sans levier, sauf F9 et F10. Le panier vaut 1/3 BTC, 1/3 ETH, 1/3 SOL. Chaque tiers est investi ou en USDC selon son propre signal. On échange quand un signal change et le 1er du mois. Les liquidités rapportent 0 %. Capital de départ 10 000 USDC.

Coût par échange (aller simple) : 0,05 %, 0,10 %, 0,15 %, 0,30 % (hypothèse de base), 0,60 %.

## 5. Stratégies, 27 réglages

| Famille | Règle | Réglages |
|---|---|---|
| F1 | Prix au-dessus de sa moyenne mobile | 50, 100, 150, 200 j |
| F2 | Croisement de moyennes exponentielles | 10/50, 20/100, 50/200 |
| F3 | Donchian, achat au plus haut, sortie au plus bas | 20/10, 55/20, 100/50 |
| F4 | Rendement passé positif | 30, 60, 90, 180 j |
| F5 | Cassure de volatilité : achat au-dessus de MME20 + k ATR14, sortie sous MME20 | k = 1, 2 |
| F6 | F1 à 100 j avec filtre de régime | BTC > MM200 ; volatilité 30 j sous son 80e centile sur 365 j |
| F7 | Rotation : le plus fort des trois sur L jours s'il est positif, décision le lundi | 30, 60, 90 j |
| F8 | Retour à la moyenne : achat à −2 écarts types de la MM20, sortie à la MM20 ou après 10 j | sans filtre ; seulement au-dessus de la MM200 |
| F9 | Achat ou vente à découvert selon F1, perpétuels, financement compris | 100, 200 j |
| F10 | Portage permanent : comptant acheté, perpétuel vendu | 1 |
| **E** | **Vote : part investie = part des 14 réglages F1 à F4 qui sont acheteurs** | aucun choix |

En plus, à titre de comparaison de plateforme : règles actuelles du bot AudaceFI transposées à BTC, ETH et SOL en 15 min (sans filtre de volume).

## 6. Choix du candidat, sans regarder l'OOS

1. **Candidat principal : E.** Il ne choisit aucun réglage, donc rien à surajuster.
2. Candidat secondaire : dans la famille (F1 à F8) au meilleur Sharpe **médian** en IS sur le panier à 0,30 %, le réglage du milieu de la grille (pour deux réglages, le premier).

Toutes les autres lignes OOS sont descriptives. Un bon chiffre OOS hors candidats n'est pas une découverte.

## 7. Critères, tous sur l'OOS du panier

| N° | Critère | Seuil |
|---|---|---|
| C1 | Rendement net à 0,30 % | > 0, donc mieux que les liquidités |
| C2 | Contre SOL, BTC et 50/50 détenus | rendement > SOL et Sharpe > les trois |
| C3 | Baisse maximale | ≤ 2/3 de celle du panier détenu |
| C4 | Coûts doublés (0,60 %) | rendement > 0 |
| C5 | Réglages décalés de ±20 % | tous positifs |
| C6 | Hasard : 5 000 décalages circulaires des mêmes positions | Sharpe au-dessus du 95e centile |
| C7 | Années 2024, 2025, 2026 | meilleur que le panier détenu au moins 2 fois sur 3, et rendement total encore > 0 sans la meilleure année |
| C8 | Sharpe déflaté pour tous les essais de la nuit et du projet | > 0,95 |
| C9 | Un jour de retard d'exécution | rendement > 0 |

**Verdicts possibles.** Tout passe : « candidate au papier » (jamais au réel directement). C1 à C5, C7 et C9 passent mais pas C6 ou C8 : « réduit le risque, avantage non prouvé ». Sinon : « rejetée ».

## 8. Contrôles du moteur

Prix constants : la perte vaut exactement les coûts. Signal toujours acheteur : égal à la détention. Signal lisant le futur : gain énorme, donc le moteur le détecte ; le même signal retardé d'un jour ne doit rien garder. Recalcul séparé d'une stratégie par une autre méthode.
