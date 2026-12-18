# Bot AudaceFI, version du 18/12/2026

Ce dossier contient le bot qui trade en ce moment sur AudaceFI (catégorie degen, saison 6). Il cherche des memecoins en hausse sur l'heure, en prend au plus deux à la fois avec 15 % du capital chacun, puis les revend selon des règles de prix. Tout se passe sur le devnet de Solana, sans vrai argent.

## Installation

Il faut Node 22 ou plus récent. Dans le dossier, lance `npm install`, puis copie `.env.example` en `.env` et mets-y ta propre clé d'API AudaceFI (à créer dans le Control Panel du site). La clé secrète du portefeuille de saison se place dans `../secrets/audacefi-wallet.json`, ou ailleurs avec la variable `AUDACEFI_WALLET_PATH`. Aucune clé n'est fournie dans ce zip.

## Tester sans risque

Sans l'option `--live`, le bot tourne en simulation. Il lit le marché et le compte, calcule ce qu'il ferait et l'écrit dans `journal/bot.log`, mais il ne passe aucun ordre.

```bash
node bot.mjs --once
```

`--once` fait un seul cycle. Sans cette option, il tourne en boucle toutes les 5 minutes.

Attention, `node bot.mjs --live` passe de vrais ordres sur le portefeuille lié à la clé. Il ne faut jamais faire tourner deux bots en `--live` sur le même compte, car ils se marcheraient dessus. Le mien tourne déjà sur mon Mac. Pour tester en réel, il te faut ton propre compte AudaceFI, avec ta clé et ton portefeuille.

## Où changer les réglages

Tous les réglages sont dans l'objet `CONFIG` en haut de `bot.mjs`, et chacun peut aussi se changer par une variable d'environnement (par exemple `BOT_STOP_LOSS=0.04 node bot.mjs --once`). Les règles principales sont l'entrée sur une hausse d'au moins 2 % sur 1 h avec 1 M$ de liquidité, le stop à -5 %, la vente de la moitié à +6 %, le stop suiveur qui vend après un recul de 4 % depuis le plus haut (dès +6 %), le stop au prix d'entrée dès +4 %, la sortie au bout de 12 h si le gain reste sous 2 %, et l'arrêt du jour à -3 % depuis le plus haut. Le contrôle des devis et le plafond de sécurité de 40 trades par jour sont dans `lib/execute.mjs`.

## Les autres fichiers

`analyse.mjs` sort une analyse trade par trade de la saison en cours, en lecture seule. `bilan.mjs` compare le résultat AudaceFI au résultat avec les coûts d'un vrai réseau. `fantome.mjs` est un portefeuille papier qui teste d'autres réglages sur les mêmes signaux. `outils/rejeu-saison5.mjs` rejoue la saison 5 avec les règles actuelles. Le dossier `donnees/` contient le journal et les trades du bot depuis le 16/12, pour tester des idées sur de vrais cas.

Les fichiers de `outils/` qui finissent en `.sh` et `.plist` servent à faire tourner le bot sur mon Mac (lancement automatique, vente avant la mise en veille) et contiennent mes chemins de dossier, il faut les adapter avant de s'en servir.

## Ce qui reste à améliorer

`CHANGEMENTS.md` donne chaque changement avec sa raison, et `SUIVI-SAISONS.md` donne les résultats. Le point le plus faible est qu'une position qui monte entre +2 et +4 % n'est protégée par rien et peut redescendre jusqu'au stop (Fartcoin le 17/12, -84 USDC). Les achats faits juste après un gros pic sur 5 minutes perdent aussi souvent. Avec les coûts d'un vrai réseau, les deux saisons restent légèrement négatives, donc il faudrait surtout gagner plus par trade.
