#!/bin/bash
# Lancé par sleepwatcher (~/.sleep) juste avant la mise en veille du Mac.
# Demande au bot AudaceFI de tout vendre (signal USR1) et attend qu'il ait fini, 25 s au plus.
DIR="/Users/teobrondel/Bot Trading Jonathan/audacefi"
PID=$(pgrep -f "node bot.mjs --live" | head -1)
# Portefeuilles papier : ils vendent aussi avant la veille (sauf « veille »), sans attente (aucun ordre réel).
FPID=$(pgrep -f "node fantome.mjs" | head -1)
[ -n "$FPID" ] && kill -USR1 "$FPID"
[ -z "$PID" ] && exit 0
rm -f "$DIR/journal/veille-ok" "$DIR/journal/veille-echec"
kill -USR1 "$PID"
for i in $(seq 1 50); do
  [ -f "$DIR/journal/veille-ok" ] && exit 0
  if [ -f "$DIR/journal/veille-echec" ]; then
    echo "$(date -u +%FT%TZ) avant-veille : ventes incomplètes, des positions restent ouvertes pendant la veille" >> "$DIR/journal/bot.log"
    exit 1
  fi
  sleep 0.5
done
echo "$(date -u +%FT%TZ) avant-veille : pas de confirmation du bot après 25 s" >> "$DIR/journal/bot.log"
