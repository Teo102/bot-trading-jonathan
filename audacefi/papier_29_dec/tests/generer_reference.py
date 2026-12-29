"""Écrit tests/reference_vote.json avec le code Python de la recherche : clôtures, votes et équité du backtest.
Usage : python -I generer_reference.py <scripts> <donnees> <sortie>"""
import sys, json; sys.path.insert(0, sys.argv[1])
from commun import *
d = charger(sys.argv[2]); S = [FONC[f](d, *p) for f in ('F1', 'F2', 'F3', 'F4') for p in GRILLE[f]]; E = vote(d) / 3; c = d['c']; out = {}
for a in ACTIFS:
    k = c[a].notna(); out[a] = dict(debut=str(c.index[k][0].date()), c=c[a][k].tolist(), v=[int(''.join(str(int(s[a].iloc[i])) for s in S), 2) for i in np.flatnonzero(k)])
out['equite'] = {str(x): float(jouer(d, E, OOS, x)[1].iloc[-1]) for x in (.0005, .003)}
json.dump(out, open(sys.argv[3], 'w'), separators=(',', ':')); print(c.index[-1].date(), out['equite'])
