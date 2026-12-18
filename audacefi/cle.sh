#!/bin/bash
# Enregistre la clé d'API AudaceFI dans audacefi/.env, sans l'afficher, puis vérifie qu'AudaceFI l'accepte.
# À lancer soi-même : bash audacefi/cle.sh, puis coller la clé quand elle est demandée (rien ne s'affiche).
# 18/12 : l'ancienne version surveillait le presse-papiers pendant 3 minutes et pouvait envoyer à l'API
# un autre secret copié entre-temps. La clé est maintenant saisie à la main, à l'invite.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ENV="$DIR/.env"
base="https://sandbox.audacefi.app/api"

printf "Colle la clé d'API AudaceFI puis Entrée (la saisie reste invisible) : "
IFS= read -rs k
echo
k="$(printf '%s' "$k" | tr -d '[:space:]')"
if [ ${#k} -lt 20 ] || ! [[ "$k" =~ ^[A-Za-z0-9._~+/=_-]+$ ]]; then echo "Cela ne ressemble pas à une clé. Rien n'a été modifié."; exit 1; fi

code=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $k" "$base/v1/me/state?category=degen")
if [ "$code" != "200" ]; then echo "AudaceFI refuse cette clé (HTTP $code). Rien n'a été modifié."; exit 1; fi

umask 077
printf 'AUDACEFI_API_KEY=%s\nAUDACEFI_API_BASE=%s\n' "$k" "$base" > "$ENV"
chmod 600 "$ENV"
echo "Clé acceptée par AudaceFI (HTTP 200) et enregistrée dans audacefi/.env (lisible par toi seul)."
