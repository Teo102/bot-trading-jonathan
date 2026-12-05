# Tri des pistes à fréquence quotidienne (H48 à H55), 05/12/2026

Écrit le 05/12/2026 par Claude, à la demande de Jonathan et Téo, selon la grille T1 à T10 de `validation-edge` § 0 bis. **Aucun rendement lu, aucun backtest.** Les seules lectures sont des listes, des dates et des descriptions d'API. Les ordres de grandeur de mouvement brut sont des estimations entre crochets, pas des mesures. Résultat de recherche : aucun ordre, aucune recommandation d'investissement.

## 1. Résultat de l'audit de réplication de STRAT-06 (H47)

Exécution sur le serveur le 05/12/2026 de 11:43 à 11:56 UTC, après mise à jour du dépôt (`git pull`, commit 0b004b2), 7 tests synthétiques verts, 920 Mo libres au départ (garde-fou de 300 Mo). 2 352 appels publics, 93 erreurs rattrapées par les nouvelles tentatives. Aucun prix ni rendement écrit. Sorties : `recherche/audit_replication/audit_replication_20261205T114319Z.json` et `.md`. Échantillon tiré au hasard avec la graine 20261201 : 30 contrats délistés et 10 actifs par plateforme, fenêtre des 90 premiers jours de vie, seuil de 60 jours couverts.

| Plateforme | Délistés trouvés | Bougies 1 h (délistés / actifs) | Prix de marque 1 h | Financement | Disque estimé | Verdict |
|---|---|---|---|---|---|---|
| **Bybit** | **324** (1 169 symboles USDT dans l'archive publique, 843 actifs dans l'API) | 28/30 et 8/10 | 28/30 et 9/10 | 30/30 et 9/10 | 404 Mo | **passe** |
| OKX | **0** : l'API ne connaît pas les contrats retirés (38 noms testés, code 51001 « instrument inexistant ») | aucun délisté ; 9/10 actifs | aucun délisté ; 9/10 actifs | **0/10** : l'API ne remonte qu'à environ 3 mois (plus ancien taux lu : 02/09/2026) | 188 Mo | **échoue (biais du survivant, T4)** |
| Hyperliquid | 56 (drapeau `isDelisted`) | **3/30** et 0/10 (5 000 dernières bougies seulement, délistés non servis) | **0/30** : aucun historique de prix de marque par l'API | 30/30 et 10/10 | 81 Mo | **échoue (T4)** |

Lecture :
- **Seul Bybit permet une réplication honnête** de STRAT-06 en cohortes quotidiennes (STRAT-06-ter) : les contrats délistés gardent leurs bougies, leur prix de marque et leur financement dans l'API, et l'archive publique date leur vie du 25/03/2020 au 01/12/2026. Les 1 ou 2 actifs sans 60 jours de données sont probablement des cotations trop récentes [non vérifié contrat par contrat].
- **Disque** : un téléchargement complet de la fenêtre utile ferait environ 404 Mo pour 920 Mo libres. Il faut le réduire avant de lancer : ne télécharger que les contrats qui passent le filtre de liquidité, compresser, et libérer le cache du criblage de H20 (environ 30 Mo).
- **Précaution (leçon L9)** : un symbole absent de l'API peut être un contrat renommé et non délisté. La fiche de réplication devra rapprocher les renommages par les annonces avant de compter les délistés.
- OKX et Hyperliquid restent utilisables pour une collecte en avant, pas pour un historique sans biais.

## 2. Contraintes reprises des échecs passés

Interdits par la demande et par le registre : scalping 5 et 15 minutes (STRAT-08), effets horaires (H14, H39), indicateurs techniques sur bougies journalières (STRAT-01, STRAT-11), portage de financement (H02, H10, H20, H31), vitesse et tenue de carnet passive. Exigences : un payeur clair (T1) et un mouvement brut moyen par position nettement au-dessus de l'aller-retour preneur d'environ 0,14 %.

## 3. Vérifications de données faites le 05/12/2026 (T4)

- **Hyperliquid.** L'API publique ne donne que l'état courant : intérêt ouvert, financement, prix de marque et milieu du jour (`metaAndAssetCtxs`, 235 actifs lus à 11:48 UTC), et l'état d'un compte à la fois. Aucune série historique d'intérêt ouvert ni de prix de marque, aucune liste de toutes les positions ni des niveaux de liquidation. Les bougies sont limitées aux 5 000 dernières. Les archives S3 (`hyperliquid-archive`, `hl-mainnet-node-data`) sont « requester pays », mises à jour « environ une fois par mois », sans garantie, et « des données peuvent manquer » (documentation officielle lue le 05/12/2026). **T4 échoue pour un historique gratuit et fiable.**
- **Actions américaines sur Binance.** Les 12 actions et fonds de l'univers de STRAT-09 sont cotés depuis le 02/02 au 21/05/2026, soit **142 à 220 nuits ouvrées** jusqu'au 04/12/2026 (liste du 19/11). La médiane des 204 actions cotées date du 02/07/2026. Bougies 1 h, indice et marque archivés depuis la cotation (audit du 19/11).
- **Matières premières sur Binance.** Le CME Globex ne ferme qu'une heure par jour en semaine (de 17:00 à 18:00 à New York) : **il n'y a pas de nuit fermée** à exploiter, seulement le week-end déjà couvert par STRAT-09.
- **Intérêt ouvert de Binance.** Archives `metrics` à 5 minutes disponibles depuis fin 2021, déjà utilisées par STRAT-08 (décalage de 5 minutes corrigé).

## 4. Tableau du tri

| N° | Piste | Payeur (T1) | Positions par semaine [estimation] | Mouvement brut contre coûts (T2) | Données (T3, T4) | Accès (T6) | Verdict |
|---|---|---|---|---|---|---|---|
| **H48** | **Excès de nuit sur les actions américaines de Binance** : position inverse d'un mouvement de nuit d'au moins k σ, prise **avant l'ouverture de l'avant-séance américaine (04:00 New York)**, sortie après l'ouverture de 09:30 | Celui qui traite la nuit sans arbitrage possible (même payeur que STRAT-09, et note de Binance Research du 22/09/2026 sur la nuit) | 5 nuits, environ 10 à 15 positions | Mouvements de nuit d'une action de l'ordre de 1 à 3 % au-dessus du seuil [non mesuré] ; un retour d'un tiers dépasserait largement 0,14 % | 142 à 220 nuits par contrat depuis février à mai 2026, archives complètes ; backtest court possible, à confirmer par un papier | Comme STRAT-09 | **passe** |
| H49 | Positions, levier et niveaux de liquidation sur Hyperliquid (axe A) | Les comptes trop levés liquidés | Variable | Inconnu | **Pas d'historique gratuit** : API en état courant seulement, S3 payant et incomplet | Hyperliquid sans KYC [à vérifier pour la France et les Émirats] | **écartée pour un test historique (T4)** ; même famille que STRAT-08 (T9) ; une collecte en avant serait possible mais sans test avant des mois |
| H50 | Retour à la moyenne sectoriel ou par paires crypto, 1 à 5 jours (axe C) | Fournisseurs de liquidité contre traders qui sur-réagissent | 10 à 30 | Écarts de paires de quelques dixièmes de point, rotation quotidienne [non mesuré] | Archives complètes | Simple | **écartée (T2, T9, T10)** : voisine de H03 et H40, paires qui se découplent sans prévenir |
| H51 | Paires d'actions américaines sur Binance, 1 à 5 jours (axe C) | Arbitrage statistique classique | 5 à 10 | Écarts faibles, frais sur quatre ordres | Moins d'un an de perpétuels | Simple | **pas maintenant (T3)** |
| H52 | Variation extrême d'intérêt ouvert sans financement anormal (axe D) | Positions forcées qui se dénouent | 3 à 10 | Inconnu | Archives `metrics` depuis fin 2021 (T4 passe) | Simple | **affaiblie (T9)** : très proche de H05 (encombrement par l'intérêt ouvert, rejetée) et de STRAT-08 |
| H53 | Premières 24 à 72 heures des nouveaux perpétuels (axe D) | Acheteurs de cotation pris dans l'euphorie | 1 à 3 (une à deux cotations par semaine) | Mouvements de plusieurs pourcents [non mesuré], forte variance | Archives depuis l'heure de cotation, environ 400 cotations depuis 2021 | Simple | **passe sous conditions** : pas vraiment quotidienne ; famille de STRAT-06 (T9) ; **à intégrer à H47** plutôt qu'à tester seule |
| H54 | Annonces de cotation (Upbit, Binance au comptant), 24 à 72 heures (axe E) | Particuliers coréens et suiveurs | 1 à 3 | Le gros du mouvement se fait dans les premières minutes | Archive des annonces à reconstruire | Simple | **écartée (T5)** : la vitesse décide |
| H55 | Actions coréennes et de Hong Kong sur Binance, nuit locale (axe E) | Comme H48 | 2 à 5 | Inconnu | Moins d'un an, liquidité du week-end sous 0,5 M USDT par heure (audit du 19/11) | Simple | **écartée (T2, T3)** |

Les axes B (contrats non crypto en semaine) et D (sur-réactions quotidiennes d'actifs liquides) recoupent H48 et H40 : la seule nuit fermée en semaine est celle des actions, et la sur-réaction journalière du BTC ou de l'ETH a déjà été écartée (H40, T9).

## 5. Point d’attention pour STRAT-09, relevé en écrivant H48

L'avant-séance américaine ouvre à **04:00 New York**. STRAT-09 décide pour les actions le lundi à **08:00** : à cette heure, le sous-jacent se traite déjà depuis quatre heures en avant-séance, et une partie du retour vers le sous-jacent a pu se faire avant l'entrée. Les règles de STRAT-09 sont figées et ne changent pas ; ce risque est consigné au journal et sera lu au point d'étape. H48 évite ce piège en décidant avant 04:00.

## 6. Recommandation

1. **H47 sur Bybit seulement (STRAT-06-ter, cohortes quotidiennes)** : l’audit passe sur Bybit et échoue sur OKX et Hyperliquid. Prochaine étape : fiche de réplication figée avant tout calcul, téléchargement réduit pour tenir sur le disque, en y intégrant les 24 à 72 premières heures (H53) comme simple mesure descriptive, sans nouvelle règle.
2. **H48 (excès de nuit sur les actions américaines)** : c'est la seule piste quotidienne qui coche à la fois un payeur clair, des mouvements bruts largement au-dessus des coûts et un historique déjà archivé. Plan proposé : fiche figée avant tout rendement, contrôle sans rendement (nombre de signaux par nuit), backtest court sur février à juillet 2026 en développement et août à novembre 2026 en validation, puis papier en avant à côté de STRAT-09.
3. **Tout le reste est écarté ou attend** : Hyperliquid n'a pas d'historique gratuit, les paires et le retour à la moyenne sont des pièges à frais, et les annonces de cotation se jouent à la vitesse.
