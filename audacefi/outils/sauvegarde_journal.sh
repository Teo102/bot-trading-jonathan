#!/bin/bash
# Sauvegarde du dossier journal/ (bug 7 du 29/12 : aucune copie n'existait, la saison 5 est perdue).
# Archive compressée et datée, vérifiée, hors du dépôt git. Lecture seule sur journal/ : sans effet sur le bot en marche.
# Seul journal/ est copié. .env, secrets/ et les fichiers de clés sont exclus, et l'archive est refusée si elle en contient.
#
#   bash outils/sauvegarde_journal.sh            copie dans ~/Sauvegardes-AudaceFi
#   bash outils/sauvegarde_journal.sh --icloud   en plus, copie dans iCloud Drive
#   bash outils/sauvegarde_journal.sh --drive    en plus, copie dans Google Drive (dossier synchronisé du Mac)
#
# Les anciennes archives ne sont jamais effacées. Restaurer : tar -xzf <archive> -C <dossier vide>
set -euo pipefail
umask 077

DIR="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${SAUVEGARDE_DEST:-$HOME/Sauvegardes-AudaceFi}"
ICLOUD="$HOME/Library/Mobile Documents/com~apple~CloudDocs"
RC=0
absent() { echo "ATTENTION : $1, copie dans le cloud non faite" >&2; RC=1; } # la copie locale se fait quand même
stop() { echo "ARRÊT : $1" >&2; exit 1; }

CLOUDS=()
for a in "$@"; do
  case "$a" in
    --icloud) if [ -d "$ICLOUD" ]; then CLOUDS+=("$ICLOUD"); else absent "iCloud Drive introuvable sur ce Mac"; fi ;;
    --drive)
      G=""
      for d in "$HOME/Library/CloudStorage/GoogleDrive-"*/"My Drive" "$HOME/Library/CloudStorage/GoogleDrive-"*/"Mon Drive"; do
        [ -d "$d" ] && { G="$d"; break; }
      done
      if [ -n "$G" ]; then CLOUDS+=("$G"); else absent "Google Drive introuvable sur ce Mac"; fi ;;
    *) stop "option inconnue : $a (options : --icloud, --drive)" ;;
  esac
done

[ -d "$DIR/journal" ] || stop "dossier journal/ introuvable dans $DIR"
mkdir -p "$DEST"
git -C "$DEST" rev-parse --is-inside-work-tree >/dev/null 2>&1 && stop "$DEST est dans un dépôt git, choisir un autre dossier"

NAME="audacefi-journal-$(date +%Y%m%d-%H%M%S)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# Copie d'abord, archive ensuite : le bot écrit pendant ce temps, l'archive porte sur une copie qui ne bouge plus.
# Les liens symboliques ne sont pas suivis (--links) : aucun fichier hors de journal/ ne peut entrer.
rsync -a --links --exclude='.env*' --exclude='secrets' --exclude='*.key' --exclude='*.pem' --exclude='*wallet*.json' \
  --exclude='*.tmp' --exclude='.DS_Store' "$DIR/journal/" "$TMP/journal/"

# Contrôles : aucun nom de fichier sensible, aucune clé secrète Solana (tableau de 64 nombres) dans le contenu.
if find "$TMP/journal" \( -name '.env*' -o -name 'secrets' -o -name '*.key' -o -name '*.pem' \) | grep -q .; then stop "fichier sensible dans la copie, rien n'a été sauvegardé"; fi
if grep -rqE '\[[[:space:]]*([0-9]{1,3}[[:space:]]*,[[:space:]]*){63}[0-9]{1,3}[[:space:]]*\]' "$TMP/journal"; then stop "une clé secrète semble présente dans journal/, rien n'a été sauvegardé"; fi

N=$(find "$TMP/journal" -type f | wc -l | tr -d ' ')
[ "$N" -gt 0 ] || stop "journal/ est vide, rien à sauvegarder"
COPYFILE_DISABLE=1 tar -czf "$TMP/$NAME.tar.gz" -C "$TMP" journal
# L'archive est relue en entier et comparée à la copie avant d'être rangée.
mkdir "$TMP/relu"
tar -xzf "$TMP/$NAME.tar.gz" -C "$TMP/relu"
diff -r "$TMP/journal" "$TMP/relu/journal" >/dev/null || stop "l'archive relue diffère de l'original"
SUM=$(shasum -a 256 "$TMP/$NAME.tar.gz" | cut -d' ' -f1)

ranger() { # copie sous un nom provisoire, vérifie l'empreinte, puis renomme
  mkdir -p "$1"
  [ ! -e "$1/$NAME.tar.gz" ] || stop "$1/$NAME.tar.gz existe déjà"
  cp "$TMP/$NAME.tar.gz" "$1/.$NAME.partiel"
  [ "$(shasum -a 256 "$1/.$NAME.partiel" | cut -d' ' -f1)" = "$SUM" ] || { rm -f "$1/.$NAME.partiel"; stop "copie abîmée dans $1"; }
  mv "$1/.$NAME.partiel" "$1/$NAME.tar.gz"
  echo "$SUM  $NAME.tar.gz" >> "$1/EMPREINTES.txt"
  echo "Sauvegardé : $1/$NAME.tar.gz ($(du -h "$1/$NAME.tar.gz" | cut -f1 | tr -d ' '), $N fichiers)"
}
ranger "$DEST"
for c in ${CLOUDS[@]+"${CLOUDS[@]}"}; do ranger "$c/Sauvegardes-AudaceFi"; done
[ ${#CLOUDS[@]} -gt 0 ] || echo "Copie sur ce Mac seulement. Pour une copie hors du Mac : --icloud ou --drive"
exit $RC
