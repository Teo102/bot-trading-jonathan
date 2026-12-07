# AudaceFI (bac à sable, saison 5)

Essai des stratégies sur AudaceFI, à part du système de trading. Tout passe par le bac à sable `https://sandbox.audacefi.app/api` et par le devnet Solana.

La clé se met dans `audacefi/.env` (`AUDACEFI_API_KEY=...`). Ce fichier est ignoré par git et ne doit jamais être lu ni copié.

Lecture de l'état du compte et de la liste des jetons autorisés (GET uniquement) :

    node audacefi/api.mjs "/v1/me/state?category=degen"
    node audacefi/api.mjs "/v1/me/allowlist?category=degen"
    node audacefi/api.mjs /v1/devnet/bench

Exécution des swaps (étape 3) pas encore écrite. Le paquet `@audacefi/bench-client` cité par AudaceFI n'est pas publié sur npm (404 le 07/12/2026) et le programme devnet `5VHyUtobwi2gcBbYQCfwQnguhpnVYPyWQdKuuKmDQKzp` ne publie pas d'IDL Anchor. Sans ce paquet, on ne connaît pas le format des instructions `post_price` et `swap`.
