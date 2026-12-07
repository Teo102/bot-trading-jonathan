# AudaceFI (bac à sable, saison 5)

Essai des stratégies sur AudaceFI, à part du système de trading. Tout passe par le bac à sable `https://sandbox.audacefi.app/api` et par le devnet Solana.

La clé d'API se met dans `audacefi/.env` (`AUDACEFI_API_KEY=...`). La clé secrète du portefeuille de saison se met dans `secrets/audacefi-wallet.json`, soit au format Solana CLI (tableau de 64 nombres) soit en chaîne base58 exportée de Phantom. Ces deux fichiers sont ignorés par git et ne doivent jamais être lus ni copiés. Le script vérifie que la clé chargée correspond bien au portefeuille inscrit.

Lecture de l'état du compte et de la liste autorisée (GET uniquement) :

    node audacefi/api.mjs "/v1/me/state?category=degen"
    node audacefi/api.mjs "/v1/me/allowlist?category=degen"

Swap, en simulation par défaut (aucun envoi, aucune lecture de la clé du portefeuille) :

    node audacefi/swap.mjs buy  <JETON> <montant USDC>
    node audacefi/swap.mjs sell <JETON> <quantité>

On ajoute `--execute` pour passer l'ordre. Le script refuse s'il n'y a pas de saison active, si le jeton n'est pas éligible, si l'achat dépasse 500 USDC (`AUDACEFI_MAX_USDC_PER_TRADE`), si le plafond de trades du jour est atteint ou si le RPC n'est pas le devnet. Chaque ordre est noté dans `audacefi/journal/trades.jsonl`.

Le paquet `@audacefi/bench-client` cité par AudaceFI n'est pas publié sur npm (404 le 07/12/2026). Les constructeurs d'instructions de `lib/bench.mjs` sont recopiés du code public du site, qui embarque ce module. Les adresses dérivées ont été comparées à celles que renvoie `/v1/devnet/bench` et elles sont identiques. Seuls les swaps qui passent par l'USDC sont gérés pour l'instant (pas les routes jeton contre jeton).
