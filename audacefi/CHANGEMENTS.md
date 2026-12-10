# Changements du bot pendant la saison 5

Chaque changement de règle est noté ici avec son heure, pour séparer les périodes au bilan. Un changement n'est actif qu'après le redémarrage du service sur le serveur (heure lue dans `systemctl show audacefi-bot -p ExecMainStartTimestamp`).

| Date (UTC) | Type | Changement | Raison |
|---|---|---|---|
| 07/12 10:47 | correctif | Bascule sur GeckoTerminal quand DexScreener refuse | Le serveur Scaleway reçoit un 403 de DexScreener |
| 07/12 12:23 | correctif | Jetons sans coffre AudaceFI écartés, pause de 2 h après un échec d'entrée | 502 à la co-signature sur CLAUDIA et Pois, 10 essais ratés |
| 08/12 (après redémarrage) | règle | Sortie par le temps : position revendue si elle n'a pas pris +2 % après 12 h | Après une journée, les 2 places étaient prises et le bot ne faisait plus que garder (MET à -3 % après 16 h) |
| 08/12 (après redémarrage, vers 09:20) | correctif | Positions suivies avec les prix AudaceFI (Jupiter) et prix d'entrée = prix réellement payé ; GeckoTerminal ne sert plus qu'aux signaux d'entrée. Les deux positions ouvertes (jellyjelly, BOME) sont recalées sur leur prix payé | Écart entre GeckoTerminal et les prix d'AudaceFI : stop d'ANSEM déclenché à -5,7 % alors que la vente s'est faite à l'équilibre, ACT vue à +0,8 % pour une vente réelle à +5,4 % |
| 09/12 (après redémarrage, vers 12:50) | règle | Stop remonté au prix d'entrée (+0,3 % pour les frais) dès qu'une position a touché +4 % | BOME est monté à +5,4 % puis a fini à -3,4 % (-53 USDC). Rejoué sur les 9 trades, seul BOME est touché et aucun gagnant n'est coupé plus tôt |
| 09/12 (même redémarrage) | règle | Liquidité minimum relevée de 50 000 $ à 1 M$ | Les 3 trades sur des pools sous 1 M$ (MET, ANSEM, CLOUD) sont perdants ou nuls (-146 USDC), 5 des 6 au-dessus sont gagnants ; pools plus profonds = moins de glissement en coûts réels. Univers actif ramené de 14 à 9 jetons au moment du test (35 jetons au-dessus de 1 M$). Échantillon faible, à juger au bilan |
| 09/12 17:47 | outil | Bot fantôme lancé à côté (service `audacefi-fantome`) : mêmes signaux et règles, portefeuille papier de 10 000 USDC, aucune limite d'échanges, 0,6 % de coûts par échange. Aucun effet sur le bot réel | Savoir si la limite de 10 échanges par jour (engagement Conservative, ventes comprises) coûte des gains une fois les vrais frais payés |
| 10/12 07:21 | outil | Fantôme sans limite de positions : il prend tous les signaux qui passent le filtre, 15 % chacun, tant qu'il reste de l'USDC (6 positions au plus en pratique). Le bot réel reste à 2 | Demande de Téo : faire le meilleur bot possible et voir naturellement si plus de positions servent |
