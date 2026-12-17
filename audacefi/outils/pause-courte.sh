#!/bin/bash
# À lancer juste avant de fermer le capot pour une courte pause : le bot gardera ses positions à cette fermeture-là.
# Valable 2 h et pour une seule fermeture. Sans cette commande, le bot vend tout à la fermeture.
DIR="/Users/teobrondel/Bot Trading Jonathan/audacefi"
date -u +%FT%TZ > "$DIR/journal/pause-courte"
echo "Pause courte notée : à la prochaine fermeture du capot, le bot gardera ses positions (valable 2 h)."
