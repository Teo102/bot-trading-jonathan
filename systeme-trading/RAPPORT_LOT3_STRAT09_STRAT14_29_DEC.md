# Lot 3 : STRAT-09 et STRAT-14, écarts de prix marché fermé

29/12/2026. Recherche papier seulement : aucun ordre, aucune clé, 0 € engagé. Prix publics de Binance.

## Verdict

| Stratégie | Verdict | Pourquoi | Ce que ça ne dit pas |
|---|---|---|---|
| **STRAT-09**, week-end | **Mort** sur l'historique | Le prix ne revient pas à la réouverture, il continue. −0,50 % par position **avant frais**, −0,78 % après | Le verdict officiel reste celui du papier, qui n'a encore aucune position |
| **STRAT-14**, nuit | **Faible, à une position près de « mort »** | +0,06 % brut par position pour 0,28 % de coûts, donc −0,31 % net avec les stops stressés | Les règles ne sont pas figées et le bloc de validation reste fermé |

**Capital conseillé : 0 €.** Les frais ne sont pas le problème. Les écarts sont grands (environ 4 % en moyenne) et il suffirait d'en reprendre 6 % pour payer les coûts. C'est le retour vers le prix d'avant qui n'existe pas.

Les mots « mort », « faible » et « vivant » ont été définis avant toute lecture, dans `recherche/lot3_marche_ferme/PROTOCOLE.md` (commit fe29675).

## 1. État des lieux

| | STRAT-09 | STRAT-14 |
|---|---|---|
| Idée | Parier contre le mouvement du week-end avant la réouverture | Même pari, contre le mouvement de la nuit |
| Marchés | 4 matières premières, 12 actions et fonds américains | 34 actions et fonds américains |
| Statut | Règles figées le 23/11, en papier depuis le 04/12 | Règles proposées le 05/12, **non figées** |
| Entrée | Dimanche 17:00 ou lundi 08:00, New York | 03:00, New York |
| Sortie | Dimanche 20:00 ou lundi 12:00 | 10:00 |
| Données sauvées du serveur | 1 week-end partiel : 0 position, 2 lignes du témoin BTC et ETH | Aucune, le dossier sauvegardé est vide |
| Code | Empreintes identiques au gel, 21 tests verts | 5 tests verts |

Les données déjà collectées ne permettaient donc aucun jugement. J'ai rejoué les règles sur l'historique public :

- **STRAT-09** : les 24 week-ends du 08/05 au 13/11/2026. Ses règles ont été figées sans avoir vu ces résultats.
- **STRAT-14** : le bloc de développement seul, du 02/02 au 31/07/2026.

Ces deux blocs sont maintenant consommés. Une variante de STRAT-09 devra être jugée sur des données postérieures.

## 2. Panne de Scaleway

| Repère | Date (UTC) |
|---|---|
| Dernière mesure de STRAT-09 en notre possession | 07/12 à 07:22 (sauvegarde locale) |
| Dernier signe de vie du serveur | 14/12 vers 11:35 (journal d'AudaceFI) |
| Port 22 testé, sans réponse | 28/12 à 23:11, puis 29/12 à 10:07 |
| Durée de la panne | **au moins 14 jours et 22 heures** |
| Trou dans nos données | **22 jours et 3 heures** |

**Effet sur STRAT-09**

| Week-end | Ce qui manque | Reconstitution, hors papier |
|---|---|---|
| 04/12 | Décision des actions du 07/12 à 13:00. Sans doute faite, mais restée sur le serveur | 3 positions, −0,57 % |
| 11/12 | Le serveur est tombé environ 1 h 25 avant la décision des actions | 0 signal |
| 18/12 | Tout | 1 position, +0,10 % |
| 25/12 et 01/01 | Rien : exclus d'avance, car fériés | – |

- **Trois week-ends sur 52 comptent comme vides**, selon la règle de la fiche. Ils ne sont ni rejoués ni remplacés.
- La panne n'a pas caché de gain : les trois week-ends reconstitués font −0,46 % au total.
- La chance d'atteindre les 35 week-ends actifs exigés passe d'environ 92 % à 77 %. Calcul : 75 % de week-ends actifs, comme sur l'historique.
- Le calendrier ne bouge pas : point d'étape au week-end du 23/07/2027, fin à celui du 11/02/2028.

**Effet sur STRAT-14** : les quatre relevés du carnet de 03:00, prévus du 08 au 11/12, sont perdus pour l'instant. Le gel en dépendait.

**Autres essais touchés** : STRAT-06-bis et la collecte d'options tournaient aussi sur ce serveur. Je n'y ai pas touché. Nos cotations d'options s'arrêtent au 07/12.

**Si le serveur revient** : copier `/root/week_end09_data` et `/root/nuit14_data` avant tout redémarrage. Les lignes écrites avant la panne priment alors sur les « manque » du journal local.

## 3. Écarts, coûts et résultats

Rendements par position, sauf mention contraire. « Net » désigne la série stressée, celle qui décide.

| Mesure | STRAT-09, 24 week-ends | STRAT-14, 99 nuits |
|---|---|---|
| Signaux, puis positions prises | 83, puis 68 | 118, puis 84 |
| Périodes avec position | 18 sur 24 | 35 sur 99 |
| Écart typique (médiane, positions prises) | 3,6 % | 4,2 % |
| Écart typique (médiane, tous contrats) | 1,2 % | 0,9 % |
| Coût moyen, stops compris | 0,26 % | 0,28 % |
| Financement moyen | environ 0 | environ 0 |
| **Gain brut moyen** | **−0,50 %** | **+0,06 %** |
| **Gain net moyen** | **−0,78 %** | **−0,31 %** |
| Gain net médian | −0,58 % | −0,45 % |
| Positions gagnantes | 35 % | 42 % |
| 5 % les pires, 5 % les meilleures | sous −4,3 %, au-dessus de +1,8 % | sous −5,3 %, au-dessus de +6,3 % |
| Total sur le capital (positions à 1/6) | **−8,8 %** | **−4,3 %** |
| Total avec coûts doublés | −11,6 % | −6,8 % |
| Témoin BTC et ETH | −3,1 % | −2,7 % |
| Baisse maximale | 9,1 % | 6,6 % |
| Net moyen par période, intervalle à 90 % | −0,59 % à −0,16 % | −0,17 % à +0,08 % |

Coûts supposés : 0,05 % de frais par côté, glissement de 0,10 % à l'entrée, 0,05 % à la sortie et 0,30 % au stop.

**Le retour existe-t-il ?** Sur tous les contrats, signal ou non, j'ai mesuré le lien entre l'écart et le mouvement suivant. Un retour donnerait une pente nettement négative.

| | Pente | Intervalle à 90 % | Lecture |
|---|---|---|---|
| Week-end (367 cas) | +0,05 | −0,11 à +0,24 | Aucun retour visible |
| Nuit (1 342 cas) | 0,00 | −0,21 à +0,24 | Aucun retour visible |

**Solidité**
- **STRAT-09** : le brut reste négatif quand on retire n'importe quel week-end ou n'importe quel contrat, et dans les deux moitiés de la période. Les actions font −0,65 % brut. Les matières premières font +0,14 %, sous leurs coûts, sur 13 positions.
- **STRAT-14** : la nuit du 24/06 rapporte +4,1 % à elle seule. Sans elle, le total passe à −8,4 %. Les ventes gagnent 0,89 % et les achats perdent 1,75 %, ce qui ressemble plus à un marché en baisse qu'à un retour.
- **STRAT-14, entrée 3 minutes plus tard** (contrôle ajouté après lecture) : le brut passe de +0,06 % à −0,20 % et le total net de −4,3 % à −7,9 %. Une seule position fait l'écart : AXTI, le 30/07, évite son stop de peu dans un cas (+5,0 %) et le touche dans l'autre (−16,7 %). Le mot écrit d'avance reste « faible », mais le brut ne se distingue pas de zéro.

**Contre-vérification.** Un second calcul, écrit sans reprendre mon code, retrouve à l'identique les 68 positions de STRAT-09 et les 84 de STRAT-14. Il n'a pas refait les trois week-ends de décembre ni les écarts entre contrat et indice du § 4.

## 4. Réouverture et décrochage

| Risque | STRAT-09 | STRAT-14 |
|---|---|---|
| Stops touchés | 3 sur 68 | 9 sur 84 |
| Pire position | −9,0 % (CRCL, 08/05) | −9,6 % (WDC, 27/07) |
| Pire mouvement contraire avant la sortie | −8,9 % | −16,5 % |
| Pire période, sur le capital | −2,0 % (12/06) | −3,1 % (27/07) |

- **Les pertes viennent surtout de réouvertures qui prolongent le mouvement** : 60 % des positions du week-end et 56 % de celles de nuit vont dans le mauvais sens avant frais.
- **Décrochage du contrat** : en séance, l'écart médian avec l'indice va de 0,03 à 0,09 % (16 contrats, du 08/05 au 31/07). Marché fermé, il est monté jusqu'à 4,2 % sur SOXL.
- **Limite importante** : le week-end, l'indice est calculé sur le carnet de Binance lui-même. Il ne peut pas révéler un vrai décrochage avant la réouverture.

## 5. Avocat du diable

**Contre mon verdict**
1. 24 week-ends et 35 nuits actives, c'est peu. L'échantillon suffit à écarter un gros avantage, pas à exclure un petit.
2. STRAT-09 entre le lundi à 08:00, quatre heures après le début de l'avant-séance. Le retour peut avoir eu lieu avant. STRAT-14 entre avant l'avant-séance et ne trouve pourtant rien de net.
3. La période est surtout celle de titres de semi-conducteurs très agités.

**Contre les stratégies**
1. L'univers a été choisi sur des volumes récents, puis appliqué au printemps. Ce biais n'a pas suffi à les rendre gagnantes.
2. Certains contrats de STRAT-14 sont très minces. Relevé du 29/12 à 10:25 UTC, hors de l'heure de décision : 2 600 USDT à ±0,1 % sur AXTI, 89 000 en médiane. Le glissement supposé est optimiste pour ces noms.

Verdict de la lecture adverse : **STRAT-09 rejetée, STRAT-14 affaiblie, proche du rejet.** Aucun statut n'a été changé.

## 6. Continuer la collecte papier

Le lanceur est prêt dans `papier_local/`. Il a repris les journaux sauvegardés, noté les trous et fait deux vrais passages sans erreur le 29/12. **La tâche automatique n'est pas installée** : la première commande le fait.

```bash
cd "/Users/teobrondel/Bot Trading Jonathan/systeme-trading"
.venv/bin/python -B papier_local/papier.py installer      # démarre le suivi automatique
.venv/bin/python -B papier_local/papier.py etat           # résultats et prochaines décisions
.venv/bin/python -B papier_local/papier.py desinstaller   # arrête, garde les journaux
```

| Prochaine décision | Heure de Paris |
|---|---|
| STRAT-14, relevé de nuit | mercredi 30/12 à 09:00, puis les matins qui suivent une nuit comptée |
| STRAT-09, matières premières | dimanche 10/01/2027 à 23:00 |
| STRAT-09, actions | lundi 11/01/2027 à 14:00 |

- **Le Mac doit être éveillé dans les 20 minutes qui suivent.** Sinon la décision est notée manquée, sans rattrapage.
- **STRAT-09** tourne avec le code figé, et refuse de démarrer si une empreinte a changé.
- **STRAT-14** ne note que le carnet et les signaux. Aucun résultat n'est calculé tant que les règles ne sont pas figées.
- **Sur un nouveau VPS** : copier `systeme-trading/`, installer `pandas`, `numpy` et `requests`, puis lancer `papier.py installer`, qui affiche la ligne de crontab. Un petit serveur suffit et règle le problème de veille.

## 7. Décisions pour Jonathan et Téo

1. **STRAT-14 : je conseille de la rejeter.** Elle échoue aux portes de sa propre fiche. Garder la validation fermée préserve ces données pour une autre idée.
2. **STRAT-09 : je conseille d'arrêter d'y consacrer du temps.** La laisser tourner ne coûte rien et donnerait un vrai verdict aveugle, mais ne justifie pas de louer un serveur pour elle seule.
3. **Ne pas inverser la règle** (suivre l'écart au lieu de le contrer). L'idée vient de ces mêmes données : ce serait une nouvelle hypothèse, à juger sur 2027.

## 8. Fichiers

| Fichier | Contenu |
|---|---|
| `recherche/lot3_marche_ferme/PROTOCOLE.md` | Règles, blocs et critères écrits avant lecture |
| `recherche/lot3_marche_ferme/analyse_lot3.py`, `robustesse.py`, `retard14.py` | Calculs, 5 tests verts |
| `recherche/lot3_marche_ferme/resultats/` | Positions, événements et mesures |
| `papier_local/papier.py` | Lanceur, 3 tests verts |
| `papier_local/donnees/` | Journaux du papier, à garder |

Sources : API publique de Binance (bougies, marque, indice, financement, carnets) lue le 29/12/2026 ; sauvegarde du serveur du 07/12/2026 ; fiches et journal du projet. Résultat de recherche, sans recommandation d'investissement.
