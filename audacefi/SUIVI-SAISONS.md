# Suivi des saisons AudaceFI

But : voir, saison après saison, si les gains tiennent une fois les coûts réels comptés, et si les règles ajoutées auraient aidé sur les saisons passées. « Coûts réels » = 0,6 % par échange sur un vrai réseau (frais de pool, impact, robots), contre 0,1 % chez AudaceFI.

## Résultats

| Saison | Règles | AudaceFI | Coûts réels (estimés) | Trades fermés | Gagnants |
|---|---|---|---|---|---|
| 5 (07–12/12) | réglages de la saison 5 | -1,70 % (-170 USDC) | -4,5 % (-453) | 19 | 9 |
| 5 rejouée | règles du 18/12 sur les mêmes entrées | +1,4 % (+138) | -1,2 % (-115) | 16 | 10 |
| 6 (14–19/12), finale | règles du 13 au 18/12, bot sur le Mac dès le 16/12 | +3,2 % (10 146,27 contre 9 830,31) | environ 0 % (-0,09 % sur la partie journalisée, 0,6 % par échange) | 18 (journalisés) | 14 |
| 7 (21–26/12), finale | règles du 21/12, correctifs du 24/12 en cours de saison | +2,2 % (10 367,59 contre 10 146,27) | +0,8 % à 0,30 % par échange ; environ -1,2 % aux prix du marché (`BILAN-2026-12-28.md`) | 23 | 10 |

## Rejeu de la saison 5 (18/12)

Script : `outils/rejeu-saison5.mjs`. Il reprend les 19 trades fermés (entrée, meilleur gain vu, raison et résultat de sortie, tirés d'`analyse.mjs` sur l'archive de la saison 5) et applique les règles ajoutées depuis :

- vente de la moitié à +6 % : ACT +4, ANTFUN -32, USELESS +19 (net -9) ;
- pas de rachat d'un jeton avant 24 h : jellyjelly -24, USELESS +29, BIRB +79 (net +84) ;
- contrôle du devis dans un seul sens : l'achat d'ACT à 03:45 le 11/12 aurait eu lieu (+154 d'après le témoin) au lieu du rachat à 05:45 (-79), soit +233 ;
- arrêt du jour à -3 % depuis le plus haut, trades sans limite, vente avant veille, filtre des signaux absurdes : sans effet calculable (pas d'arrêt du jour en saison 5 ; les 55 cycles bloqués par la limite de 10 trades et les places libérées par les trades supprimés auraient pu donner d'autres trades, inconnus).

Limites : ACT fait à lui seul 233 des 308 USDC gagnés ; sans lui, la saison 5 rejouée finit à -95 USDC (-1,0 %). Le rejeu ne connaît que le meilleur gain de chaque trade, pas l'ordre des mouvements. Les données brutes de la saison 5 sont sur le serveur Scaleway, injoignable depuis le 14/12.

## Ce qu'il faut regarder à chaque fin de saison

1. Résultat AudaceFI et résultat aux coûts réels (volume × 0,5 % de plus).
2. Rejouer la saison précédente avec les règles du moment, pour voir si une règle ne tient que grâce à un seul trade.
3. Les règles qui coûtent : vente partielle sur les gros gagnants (ANTFUN -32), stop au prix d'entrée jamais armé entre +2 et +4 % (Fartcoin le 17/12, -84).

## Hypothèse de coût réel revue (23/12)

Les lignes ci-dessus utilisent 0,6 % par échange, une estimation jamais mesurée. Mesure du 23/12 à 08:34 UTC avec `outils/mesurer-couts.mjs` (aller-retour de 1 500 USDC en devis Jupiter, 18 jetons tradés) : 0,30 % par échange en moyenne pondérée par notre volume, de 0 % (cbBTC, WBTC) à 0,5 % (neet, GRIFFAIN, KMNO). C'est un minimum : le glissement et les robots ne sont pas compris, et la mesure est prise à un moment calme. Hypothèse retenue ensuite par Téo : 0,30 % (`REAL_COST` dans `lib/trades.mjs`), avec 0,45 % et 0,6 % en scénarios plus sévères. À 0,30 % : saison 5 -2,8 %, saison 6 +1,65 % (partie journalisée), saison 7 +0,5 % au 23/12.

## Portefeuille papier « jetons peu chers » : critère écrit d'avance (24/12)

Écrit avant la saison 8, donc avant tout résultat. On compare `peuchers` au témoin dans la colonne « coût par jeton ». Ajout du 28/12, avant tout trade fermé de `peuchers` : la colonne « au marché », ajoutée ce jour, doit aller dans le même sens. Il faut au moins 100 trades fermés, soit environ 6 saisons au rythme actuel. L'idée n'est proposée pour le vrai bot que si le résultat est positif, meilleur que le témoin, et encore positif sans son meilleur jeton. Avant 100 trades, on regarde sans conclure.
