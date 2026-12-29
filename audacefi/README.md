# AudaceFI (bac à sable, saison 5)

Essai des stratégies sur AudaceFI, à part du système de trading. Tout passe par le bac à sable `https://sandbox.audacefi.app/api` et par le devnet Solana.

La clé d'API se met dans `audacefi/.env` (`AUDACEFI_API_KEY=...`). La clé secrète du portefeuille de saison se met dans `secrets/audacefi-wallet.json`, soit au format Solana CLI (tableau de 64 nombres) soit en chaîne base58 exportée de Phantom. Ces deux fichiers sont ignorés par git et ne doivent jamais être lus ni copiés. Le script vérifie que la clé chargée correspond bien au portefeuille inscrit.

Lecture de l'état du compte et de la liste autorisée (GET uniquement) :

    node audacefi/api.mjs "/v1/me/state?category=degen"
    node audacefi/api.mjs "/v1/me/allowlist?category=degen"

Swap, en simulation par défaut (aucun envoi, aucune lecture de la clé du portefeuille) :

    node audacefi/swap.mjs buy  <JETON> <montant USDC>
    node audacefi/swap.mjs sell <JETON> <quantité>

On ajoute `--execute` pour passer l'ordre. Le script refuse s'il n'y a pas de saison active, si le jeton n'est pas éligible, si l'achat dépasse 2 000 USDC (`AUDACEFI_MAX_USDC_PER_TRADE`), si le plafond de trades du jour est atteint ou si le RPC n'est pas le devnet. Chaque ordre est noté dans `audacefi/journal/trades.jsonl`.

Le paquet `@audacefi/bench-client` cité par AudaceFI n'est pas publié sur npm (404 le 07/12/2026). Les constructeurs d'instructions de `lib/bench.mjs` sont recopiés du code public du site, qui embarque ce module. Les adresses dérivées ont été comparées à celles que renvoie `/v1/devnet/bench` et elles sont identiques. Seuls les swaps qui passent par l'USDC sont gérés pour l'instant (pas les routes jeton contre jeton).

## Bot momentum (saison 5)

    node audacefi/bot.mjs --once --universe bench   # un cycle de test, sans ordre
    node audacefi/bot.mjs                           # simulation en boucle, sans ordre
    node audacefi/bot.mjs --live                    # trading réel sur le devnet

Toutes les 5 minutes, le bot lit les soldes réels du portefeuille sur le devnet et les prix du marché sur DexScreener. Il entre sur les jetons éligibles qui montent sur 1 h et 6 h sans chuter sur 5 min (liquidité au moins 1 M$, volume sur 1 h au moins 25 000 $), avec 2 positions au plus et 15 % du portefeuille chacune. Il sort à -5 % du prix d'entrée, au prix d'entrée une fois +4 % atteint, ou à -4 % du plus haut une fois +6 % atteint. Une position qui n'a pas pris +2 % après 12 h est revendue. Il passe tout en USDC et s'arrête pour la journée si le portefeuille perd 3 % depuis son plus haut de la journée UTC. Depuis le 16/12, il ne suit plus les engagements AudaceFI (10 trades, -2 % par jour, pause après deux jours perdants), qui ne comptent pas pour le classement ; un plafond de sécurité de 40 trades par jour reste dans `lib/execute.mjs`. Un jeton vendu n'est pas racheté avant 24 h. Depuis le 16/12, il vend la moitié d'une position à +6 % et laisse le reste au stop suiveur. Il n'entre plus 14 h avant la fin et revend tout 2 h avant la fin, car la photo finale exige 100 % d'USDC. Un devis AudaceFI défavorable de plus de 3 % par rapport au marché est refusé (un devis favorable est accepté jusqu'à 25 %). Les réglages se changent par variables d'environnement (`BOT_STOP_LOSS`, `BOT_POSITION_PCT`, etc., voir le haut de `bot.mjs`). Le journal est dans `audacefi/journal/bot.log` et `audacefi/journal/trades.jsonl`.

Aucune de ces règles n'a été validée par un backtest. La saison sert à tester le bot en conditions réelles, sans argent réel.

## Bilan avec coûts réels

    node audacefi/bilan.mjs

Affiche le résultat AudaceFI et, à côté, trois estimations de ce que la même suite d'échanges aurait donné sur le vrai réseau, avec un coût total par échange de 0,4 %, 0,6 % ou 1,0 % (frais de la pool, impact sur le prix et robots en plus des 0,10 % d'AudaceFI). Lecture seule, sans effet sur le bot.

## Bot fantôme

`fantome.mjs` rejoue en papier les mêmes signaux et les mêmes règles que le bot réel, sans limite d'échanges par jour ni de positions (15 % chacune tant qu'il reste de l'USDC) et avec 0,6 % de coûts par échange (réglable par `FANTOME_COST`). Il ne passe aucun ordre et ne lit pas la clé du portefeuille. Sur le serveur il tourne dans le service `audacefi-fantome` ; son journal est dans `journal/fantome.log` et `journal/fantome-trades.jsonl`. `bilan.mjs` affiche à la fin la comparaison avec le bot réel sur la même période.

### Comparaison du nombre de positions

Depuis le 10 décembre, le service Phantom gère aussi un témoin papier limité à deux positions. Pour la saison 6, le fantôme prend jusqu'à 4 positions de 7,5 % et le témoin suit les règles du bot réel (2 positions de 15 %) ; les données de la saison 5 sont dans `journal/saison5/`. La comparaison commence lors d’un cycle entièrement valorisé avec deux positions ou moins. Le témoin copie alors les liquidités, positions, plus hauts, délais de réentrée et état journalier de Phantom. Les deux utilisent les mêmes cotations et les mêmes signaux. Le gain net part de la valeur commune à cette date, positions ouvertes comprises. La baisse maximale est calculée depuis le plus haut constaté, avant et après les échanges de chaque cycle entièrement valorisé pour les deux portefeuilles.

Le fichier `journal/fantome-state.json` conserve le témoin et les statistiques dans `control` et `comparison`. Les décisions et opérations du témoin sont enregistrées dans `journal/temoin.log` et `journal/temoin-trades.jsonl`. Phantom protège sa mise après une hausse de 4 % avec un seuil calculé par `1 / (1 - coût par échange)² - 1`. Une sortie peut s’exécuter sous ce seuil entre deux observations.

Phantom et son témoin vendent une seule fois la moitié de chaque position lors du premier cycle où le cours atteint le seuil correspondant à sa durée de détention : +12 % avant 1 h, +10 % entre 1 h et 6 h, +8 % dès 6 h. Les sorties intégrales ont priorité. Quantité et coût de revient restants sont réduits de moitié. Les seuils sont expérimentaux.

## Analyse régulière

`node analyse.mjs` affiche l'analyse de la saison en cours (lecture seule). Sur le serveur, une tâche cron la lance à 00:10 et 12:10 UTC et l'enregistre dans `journal/analyses/`. Pour une saison archivée, `node analyse.mjs --dir journal/saison5 --depuis 2026-12-07 --jusqua 2026-12-12T10`.

## Bot sur le Mac (depuis le 16/12)

Le serveur Scaleway ne répond plus depuis le 14/12. Le bot tourne sur le Mac par l'agent `outils/com.teo.audacefi-bot.plist` (démarrage à l'ouverture de session, relance s'il plante). Avant la mise en veille, sleepwatcher lance `outils/avant-veille.sh`, qui demande au bot de tout vendre ; à l'arrêt du Mac, le bot vend tout puis s'arrête. Pour le redémarrer sans vendre, `outils/redemarrer-bot.sh`. Pour une courte pause (moins de 2 h), lancer `outils/pause-courte.sh` juste avant de fermer le capot : le bot gardera ses positions à cette fermeture-là.

Réglages du bot : tous dans l'objet `CONFIG` en haut de `bot.mjs` (modifiables aussi par variables d'environnement `BOT_...`), plus le plafond de sécurité de 40 trades par jour dans `lib/execute.mjs`.

## Sauvegarde et tests (depuis le 29/12)

`bash outils/sauvegarde_journal.sh` copie `journal/` dans une archive datée sous `~/Sauvegardes-AudaceFi` (options `--icloud` et `--drive` pour une copie hors du Mac). `npm test` vérifie le bot et les scripts sur un faux réseau, sans lire `.env` ni `secrets/`.
