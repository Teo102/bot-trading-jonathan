#!/bin/bash
# Met la clé d'API AudaceFI du presse-papiers dans audacefi/.env, sans jamais l'afficher,
# puis vérifie qu'AudaceFI l'accepte. À lancer soi-même : bash audacefi/cle.sh
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ENV="$DIR/.env"

looks_like_key() { [ ${#1} -ge 20 ] && [[ "$1" =~ ^[A-Za-z0-9._~+/=_-]+$ ]]; }

# Attend jusqu'à 3 minutes qu'une clé arrive dans le presse-papiers (bouton « Copy key »).
start="$(pbpaste)"
echo "En attente de la clé dans le presse-papiers (clique sur « Copy key » sur AudaceFI)…"
k=""
for _ in $(seq 1 180); do
  cur="$(pbpaste)"
  if [ "$cur" != "$start" ]; then
    cand="$(printf '%s' "$cur" | tr -d '[:space:]')"
    if looks_like_key "$cand"; then k="$cand"; break; fi
    start="$cur"
  fi
  sleep 1
done
if [ -z "$k" ]; then echo "Aucune clé reçue en 3 minutes. Rien n'a été modifié."; exit 1; fi

base="https://sandbox.audacefi.app/api"
code=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $k" "$base/v1/me/state?category=degen")
if [ "$code" != "200" ]; then echo "AudaceFI refuse cette clé (HTTP $code). Rien n'a été modifié."; exit 1; fi

umask 077
printf 'AUDACEFI_API_KEY=%s\nAUDACEFI_API_BASE=%s\n' "$k" "$base" > "$ENV"
chmod 600 "$ENV"
printf '' | pbcopy
echo "Clé acceptée par AudaceFI (HTTP 200) et enregistrée dans audacefi/.env. Presse-papiers vidé."
