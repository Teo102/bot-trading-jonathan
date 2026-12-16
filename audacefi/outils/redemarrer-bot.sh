#!/bin/bash
# Redémarre le bot AudaceFI sans qu'il vende ses positions (sinon un arrêt = vente de tout).
DIR="/Users/teobrondel/Bot Trading Jonathan/audacefi"
touch "$DIR/journal/redemarrage"
launchctl kickstart -k "gui/$(id -u)/com.teo.audacefi-bot"
