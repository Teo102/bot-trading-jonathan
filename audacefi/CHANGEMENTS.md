# Changements du bot pendant la saison 5

Chaque changement de règle est noté ici avec son heure, pour séparer les périodes au bilan. Un changement n'est actif qu'après le redémarrage du service sur le serveur (heure lue dans `systemctl show audacefi-bot -p ExecMainStartTimestamp`).

| Date (UTC) | Type | Changement | Raison |
|---|---|---|---|
| 07/12 10:47 | correctif | Bascule sur GeckoTerminal quand DexScreener refuse | Le serveur Scaleway reçoit un 403 de DexScreener |
| 07/12 12:23 | correctif | Jetons sans coffre AudaceFI écartés, pause de 2 h après un échec d'entrée | 502 à la co-signature sur CLAUDIA et Pois, 10 essais ratés |
| 08/12 (après redémarrage) | règle | Sortie par le temps : position revendue si elle n'a pas pris +2 % après 12 h | Après une journée, les 2 places étaient prises et le bot ne faisait plus que garder (MET à -3 % après 16 h) |
