#!/bin/bash
# Lancé par sleepwatcher (~/.sleep) juste avant la mise en veille du Mac.
# Demande au bot AudaceFI de tout vendre (signal USR1) et attend qu'il ait fini, 25 s au plus.
DIR="/Users/teobrondel/Bot Trading Jonathan/audacefi"
# Numéros des processus node qui exécutent la commande donnée. La même ligne de commande apparaît aussi dans caffeinate
# (qui lance le bot) et peut apparaître dans un terminal ou un éditeur : on ne garde que ceux dont le programme est node.
# Avant le 29/12, le signal partait au premier numéro trouvé, donc parfois à caffeinate, et le bot ne vendait pas.
pids_node() {
  local p
  for p in $(pgrep -f "$1"); do
    [ "$(ps -p "$p" -o ucomm= | tr -d ' ')" = "node" ] && echo "$p"
  done
}
PIDS=$(pids_node "node bot\.mjs --live")
# Portefeuilles papier : ils vendent aussi avant la veille (sauf « veille »), sans attente (aucun ordre réel).
FPIDS=$(pids_node "node fantome\.mjs$")
[ -n "$FPIDS" ] && kill -USR1 $FPIDS
[ -z "$PIDS" ] && exit 0
rm -f "$DIR/journal/veille-ok" "$DIR/journal/veille-echec"
kill -USR1 $PIDS
for i in $(seq 1 50); do
  [ -f "$DIR/journal/veille-ok" ] && exit 0
  if [ -f "$DIR/journal/veille-echec" ]; then
    echo "$(date -u +%FT%TZ) avant-veille : ventes incomplètes, des positions restent ouvertes pendant la veille" >> "$DIR/journal/bot.log"
    exit 1
  fi
  sleep 0.5
done
echo "$(date -u +%FT%TZ) avant-veille : pas de confirmation du bot après 25 s" >> "$DIR/journal/bot.log"
