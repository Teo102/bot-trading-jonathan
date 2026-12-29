# Lot 1 : correction des 7 bugs techniques, 29/12/2026

**Les 7 bugs sont corrigés, testés et installés. Le bot en marche utilise encore l'ancien code** : il n'a pas été redémarré (PID 19958, lancé le 28/12). Seuls les correctifs 1 et 7 agissent déjà.

- Aucune règle, aucun seuil, aucun filtre modifié. Réglages identiques, et 0 décision d'entrée du vrai bot changée sur 136 842 lignes de marché relues (21 au 29/12).
- Aucun ordre envoyé. `.env` et `secrets/` ni ouverts ni copiés. Tests faits avec une fausse clé, un portefeuille jetable et un faux réseau.
- **19 tests sur 19 passent.** Lancés sur l'ancien code, les tests de chacun des 7 bugs échouent : ils détectent bien les défauts.

## Les 7 bugs

| # | Cause exacte | Correctif | Test qui le prouve |
|---|---|---|---|
| 1 | `avant-veille.sh` prenait le premier PID portant la commande du bot. `caffeinate` porte la même, donc le signal pouvait partir à lui | Seuls les processus dont le programme est `node` reçoivent le signal. Même règle pour le fantôme | Leurres `caffeinate` et shell avec un PID plus petit que le faux bot : le faux bot reçoit le signal |
| 2 | La demande de veille était lue avant la lecture du coffre (réseau), jamais après | Relue juste après le coffre, puis à chaque étape de l'ordre jusqu'à la diffusion. L'achat abandonné ne met pas le jeton en pause | Veille demandée pendant le coffre, l'intention, le devis et la signature : 0 diffusion |
| 3 | Attente de 20 s, alors qu'un envoi peut durer 30 s. Ensuite le bot écrivait « veille-ok » sans l'achat en cours | Attente de 35 s. Les positions déjà ouvertes sont vendues tout de suite. Jamais « veille-ok » tant qu'un achat est en cours ou incertain ; il est revendu dès qu'il se termine | Achats de 25 s et de 40 s, et achat exécuté mais pas encore confirmé |
| 4 | Le contrôle du devis était sauté si le prix de référence manquait | Référence de secours : prix du marché, puis dernier prix vu depuis moins d'une heure. Sans référence, `executeSwap` refuse la vente et le bot alerte | Devis à −90 % refusé ; vente normale acceptée avec chaque prix de secours ; refus si tout manque |
| 5 | `NaN` devient `null` en JSON, et `null >= 0` est vrai en JavaScript | `isCandidate` et `isLiquid` exigent de vrais nombres | Même réponse en réel et après relecture JSON, seuils vérifiés aux bornes |
| 6 | `readTrades` renvoyait une liste vide pour toute erreur de lecture | Journal absent = vide ; journal illisible = erreur. Le bot garde ses stops, n'achète plus, et retrouve le vrai prix d'entrée dès que le journal redevient lisible | Journal rendu illisible puis rétabli pendant que le bot tourne |
| 7 | `journal/` est ignoré par git, sans autre copie | `outils/sauvegarde_journal.sh` : archive datée, relue et comparée, avec empreinte. Refus si une clé est détectée ou si la destination est dans un dépôt git | Contenu, exclusions, copie cloud et refus vérifiés |

**Effet mesuré du bug 5** : 1 063 signaux papier avant, 1 012 après, soit 51 faux candidats en 8 jours. Le vrai bot n'en avait aucun.

`journal/` doit rester dans `.gitignore`, car le dépôt GitHub est public.

## Redémarrer le bot

À faire Mac ouvert, quand la dernière ligne de `journal/bot.log` n'est pas un achat ou une vente en cours. Le bot garde ses positions :

    bash "/Users/teobrondel/Bot Trading Jonathan/audacefi/outils/redemarrer-bot.sh"

Contrôle, une minute plus tard. On doit voir « redémarrage demandé, arrêt sans vendre », puis « Démarrage EN RÉEL (devnet) » :

    grep -E "redémarrage demandé|Démarrage" "/Users/teobrondel/Bot Trading Jonathan/audacefi/journal/bot.log" | tail -2

Le fantôme doit aussi redémarrer pour le bug 5. Mieux vaut attendre le changement de saison (02/01, 10:00 UTC), pour ne pas mélanger deux mesures dans la saison 8 :

    launchctl kickstart -k "gui/$(id -u)/com.teo.audacefi-fantome"

Si le Mac redémarre ou si un service plante avant, launchd chargera de lui-même le nouveau code.

## Sauvegarder

    bash outils/sauvegarde_journal.sh             # ~/Sauvegardes-AudaceFi
    bash outils/sauvegarde_journal.sh --icloud    # en plus, iCloud Drive
    bash outils/sauvegarde_journal.sh --drive     # en plus, Google Drive

Première archive faite le 29/12 à 11:15 : 23 fichiers, 2,1 Mo. **Elle est encore sur ce Mac** : la copie hors du Mac attend le choix entre `--icloud` et `--drive`. Rien n'est automatique et rien n'est effacé.

## Limites

- macOS peut endormir le Mac environ 30 s après la fermeture du capot. Un achat déjà diffusé qui traîne plus longtemps peut donc rester ouvert, mais il est signalé et les stops reprennent au réveil.
- Sans aucun prix de référence, une position reste ouverte au lieu d'être bradée. En fin de saison, le bot réessaie toutes les 5 min pendant 2 h.
- `swap.mjs` demande maintenant le prix AudaceFI avant une vente manuelle réelle, sinon elle serait refusée. Ce chemin n'a pas été testé avec un ordre.

Vu sans y toucher :
- L'achat SOL de fin de saison (plancher d'exposition) part encore sans contrôle si le prix du marché de SOL manque.
- Si `trades.jsonl` ne peut plus être écrit, les ventes échouent, car l'ordre y est noté avant la diffusion.

Relancer les tests (environ 40 s) : `npm test` dans `audacefi/`.
