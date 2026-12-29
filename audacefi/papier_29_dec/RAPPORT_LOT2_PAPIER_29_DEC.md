# Lot 2, deux portefeuilles papier, 29/12/2026

**Les deux portefeuilles tournent en papier depuis le 29/12/2026 à 00:00 UTC.** 0 € réel, aucune clé, aucun ordre. Le bot en cours, `lib/`, `fantome.mjs`, `.env` et `journal/` n'ont pas été modifiés par ce lot.

Rappel : la synthèse a **rejeté** Vote E et n'a pas retenu les règles du bot sur les grandes cryptos. Ces essais servent à observer, pas à préparer un passage en réel.

## Premier relevé

### Vote E, clôture du 29/12 à 00:00 UTC (prix Binance)

| Crypto | Prix | Score | Part du compte | Signal acheteur |
|---|---|---|---|---|
| BTC | 49 024,35 $ | 0/14 | 0 % | aucun |
| ETH | 1 574,69 $ | 1/14 | 2,38 % | Donchian 20/10 |
| SOL | 60,12 $ | 0/14 | 0 % | aucun |
| USDC | | | 97,62 % | |

Un seul achat fictif : 238,09 USDC d'ETH. ETH était à 2/14 la veille, d'après la synthèse.

Valeurs à 10:15 UTC, après dix heures. C'est beaucoup trop court pour conclure :

| Ligne | Coût mesuré | Coût 0,10 % par échange |
|---|---|---|
| Vote E | 9 997,31 (−0,03 %) | 9 997,13 (−0,03 %) |
| SOL détenu | 9 938,81 (−0,61 %) | 9 930,19 (−0,70 %) |
| BTC détenu | 9 913,72 (−0,86 %) | 9 904,47 (−0,96 %) |
| Panier 33/33/33 | 9 913,17 (−0,87 %) | 9 904,76 (−0,95 %) |
| Panier investi à 48 % | 9 958,32 (−0,42 %) | 9 954,26 (−0,46 %) |
| USDC | 10 000,00 | 10 000,00 |

### AudaceFi Majors, 29/12 à 10:15 UTC

| Crypto | Prix | 5 min | 1 h | 6 h | Signal |
|---|---|---|---|---|---|
| cbBTC (BTC) | 48 604,58 $ | −0,07 % | −0,40 % | −1,30 % | non |
| WETH (ETH) | 1 557,29 $ | −0,01 % | −0,33 % | −1,61 % | non |
| SOL | 59,76 $ | 0,00 % | −0,35 % | −0,78 % | non |

124 cycles rejoués depuis minuit, aucun signal, aucun achat. Compteur : **0/100 trades**, 10 000 USDC.

### Coût d'un échange de 1 500 USDC (devis Jupiter)

| | cbBTC | WETH | SOL |
|---|---|---|---|
| 29/12, 10:19 UTC (utilisé) | 0,0066 % | 0,0256 % | 0,0132 % |
| 29/12, 10:11 UTC | 0,0054 % | 0,0159 % | 0,0103 % |
| 28/12, 23:09 UTC (synthèse) | 0,0132 % | 0,0137 % | 0,0030 % |

L'ordre de grandeur est confirmé, mais une mesure isolée est imprécise : SOL va de 0,003 % à 0,013 %. Le pire aller-retour mesuré, WETH à 0,05 %, dépasse les 0,03 % retenus pour les majors. Le niveau à 0,03 % est donc optimiste, et le critère se juge à 0,10 %.

## Vérifications

| Contrôle | Résultat |
|---|---|
| 14 votes par jour, BTC et ETH depuis 2017, SOL depuis 2020, contre le code Python de la recherche | identiques tous les jours |
| Vote E rejoué de 2024 au 27/12/2026 | 13 548,63 USDC à 0,05 % par échange, comme le backtest (+35,5 %) |
| Règles majors rejouées sur les bougies 15 min de la recherche, 2024 au 02/12/2026 | 513 trades, +0,319 % par trade, +2 670 $ (recherche : 513, +0,319 %, +2 671 $) |
| Copie des règles contre `lib/regles.mjs`, 20 000 cas tirés au hasard | mêmes décisions |
| Suivi relancé deux fois, jours manqués, panne de Binance, état abîmé | aucun doublon, même résultat, rien d'écrasé |

14 tests sur 14 passent. Le rejeu des 513 trades se fait à la main, car ses données ne sont pas versionnées.

Un relecteur indépendant a recalculé les votes du 29/12 et comparé rattrapage et passages réguliers sur 11 mois de bougies 5 min : aucun écart. Il a trouvé neuf défauts, dont deux affirmations fausses ou incomplètes de ma première version. Tous sont corrigés ici.

## Ce qu'il faut savoir

1. **Le vrai bot voit rarement cbBTC et WETH comme achetables.** Le flux DexScreener qu'il lit renvoie souvent une petite pool, d'environ 100 000 $ le 29/12, sous son minimum de 1 M$. Depuis le 21/12, cbBTC passe le seuil dans 214 relevés sur 1 467, WETH dans 20. Leurs plus grosses pools font pourtant 4,1 M$ et 3,3 M$ (DexScreener, 29/12 vers 10:08 UTC). Je n'y ai pas touché, car les règles du bot sont gelées. L'essai papier ne reprend donc pas ce filtre.
2. **Le vrai bot n'achète jamais SOL sur signal.** Il l'exclut de sa liste. L'essai l'inclut, comme demandé, donc une bonne part des 100 trades viendra d'un cas que le bot ne joue pas.
3. **Le critère « meilleur que SOL » est faible.** Un trade sur SOL a un écart nul avec SOL par construction. Dans le rejeu, 266 trades sur 513 sont sur SOL, et l'écart moyen n'est que de +0,04 % ± 0,07 %. Le bilan affiche donc le nombre de trades hors SOL.
4. **Il faudra attendre.** Aux règles de l'essai, 2026 aurait donné 157 trades en 11 mois. Le jalon des 100 trades tombe donc vers fin juillet 2027. Dans le rejeu en 15 min, le gain par trade n'était que de +0,05 % en 2026.
5. **Le rythme diffère du backtest.** L'essai suit le vrai bot, soit un cycle de 5 min avec le filtre sur 5 min. Le backtest tournait en 15 min sans ce filtre.
6. **« 0,10 % » n'a pas le même sens dans les deux essais.** Pour Vote E, je l'ai compté par échange, soit le frais Binance au comptant. Pour les majors, c'est l'aller-retour demandé.
7. **Le départ est rétroactif de dix heures.** Le code a été lancé le matin pour un départ à 00:00 UTC. Aucun trade majors n'en dépend, mais Vote E avait déjà 0,43 point d'avance sur le panier à 48 % au premier relevé. C'est peu sur 12 mois, il faut s'en souvenir si l'écart final est mince.
8. **Prix Binance en USDT.** Un décrochage de cbBTC par rapport à BTC, ou de l'USDC par rapport à l'USDT, ne se verrait pas dans les résultats.

## Pour la suite

Le suivi n'est pas automatique : je n'ai installé aucun service sur le Mac. Un passage par semaine suffit pour les trades, un par jour garde un relevé de coût quotidien.

```bash
cd "/Users/teobrondel/Bot Trading Jonathan/audacefi/papier_29_dec" && node suivi.mjs && node bilan_papier.mjs
```

| Échéance | Ce qui sera jugé |
|---|---|
| 100 trades majors | Moyenne nette positive à 0,10 %, et mieux que SOL aux mêmes heures. Verdict figé sur les 100 premiers |
| 29/12/2027 | Vote E contre le panier investi à 48 %. Abandon s'il fait moins bien, ou avant en cas de baisse de plus de 45 %. Le bilan affiche les deux chiffres |

Résultat de recherche, sans recommandation d'investissement.
