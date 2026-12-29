# Portefeuilles papier du 29/12/2026

Deux essais à 10 000 USDC fictifs, lancés le 29/12/2026 à 00:00 UTC sur accord de Téo. Aucun ordre, aucune clé, 0 € réel. Le dossier est autonome : il ne lit ni n'écrit rien dans `journal/`, et le bot AudaceFI n'est pas concerné.

## Utilisation

```bash
cd "/Users/teobrondel/Bot Trading Jonathan/audacefi/papier_29_dec"
node suivi.mjs          # met à jour les deux portefeuilles
node bilan_papier.mjs   # tableau de bord, ne modifie rien
node --test             # tests hors ligne, moins d'une seconde
```

Node 24, sans rien à installer. Le suivi rejoue toutes les bougies manquées : un passage par jour ou par semaine donne les mêmes trades, même si le Mac a dormi. Seul le coût Jupiter dépend du jour du passage. Le relancer deux fois de suite ne change rien.

## Portefeuille 1, Vote E

Chaque jour à 00:00 UTC, 14 signaux de tendance sont comptés pour BTC, ETH et SOL. Chaque crypto reçoit 1/3 du compte multiplié par score/14, le reste est en USDC. Le portefeuille s'ajuste quand un score change, et une fois par mois à la clôture de la journée du 1er, comme dans le backtest.

Il est comparé à SOL détenu, BTC détenu, un panier 33/33/33, un panier investi à 48 % en permanence, et USDC. Le panier à 48 % est là car la synthèse en fait le critère d'échec : après 12 mois, le vote doit faire mieux que lui.

Deux niveaux de coût, par échange :

| Niveau | Coût par échange |
|---|---|
| mesuré | devis Jupiter du jour, 1 500 USDC |
| pessimiste | 0,10 %, soit 0,20 % aller-retour |

## Portefeuille 2, AudaceFi Majors

Règles du bot copiées et gelées dans `regles_gelees.mjs`, un cycle toutes les 5 minutes sur SOL, cbBTC et WETH :

- **Entrée** : hausse d'au moins 2 % sur 1 h, 6 h positives, pas plus de 1 % de baisse sur 5 min. 15 % du compte par position, 2 au plus.
- **Sortie** : stop à −5 %, moitié vendue à +6 %, suiveur à −4 % dès +6 %, retour au prix d'entrée après +4 %, sortie après 12 h sous +2 %.
- **Freins** : arrêt du jour à −3 % depuis le plus haut, 24 h de pause par crypto après une vente.

Coûts comptés : 0,10 % aller-retour pour le portefeuille, et les mêmes trades recalculés à 0,03 %.

**Critère, sur les 100 premiers trades fermés** : moyenne nette positive à 0,10 %, et meilleure que SOL acheté et vendu aux mêmes heures. Le réussir n'écarte pas le hasard : il faudrait environ 900 trades.

### Ce qui diffère du vrai bot

| Différence | Raison |
|---|---|
| Prix Binance au comptant (USDT) au lieu de DexScreener et AudaceFI | Permet de rejouer les heures manquées, et évite l'avantage du prix AudaceFI en retard |
| SOL s'achète sur signal | Demandé pour cet essai. Le vrai bot l'exclut et ne l'achète qu'en fin de saison, pour l'exposition minimale |
| Pas de filtre de liquidité ni de volume | Impossible à rejouer. Les vraies pools dépassent 1 M$ le 29/12 |
| Pas de règles de saison, ni de vente avant la veille du Mac | L'essai tourne en continu |
| Pas de filtre anti-faux signal prévu le 02/01 | Il compare le marché au prix AudaceFI, non utilisé ici |

## Fichiers

| Fichier | Rôle |
|---|---|
| `journal_papier/etat.json` | État complet, seule source. `etat.json.bak` est la version d'avant |
| `journal_papier/*.csv` | Recalculés à chaque passage : scores, ordres, valeurs, trades, coûts |
| `vote.mjs`, `majors.mjs` | Calcul des deux portefeuilles |
| `donnees.mjs` | Binance et Jupiter, lecture seule |
| `tests/reference_vote.json` | Votes et résultat du backtest Python, produits par `tests/generer_reference.py` |

Le moindre changement dans `regles_gelees.mjs`, `majors.mjs` ou `vote.mjs` bloque le suivi, car une règle modifiée demande un nouveau portefeuille. Un état illisible bloque aussi, au lieu de repartir de zéro.
