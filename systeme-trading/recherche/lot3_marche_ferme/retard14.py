#!/usr/bin/env python3
"""Contrôle ajouté APRÈS lecture : STRAT-14 (développement) avec entrée à 03:03 au lieu de 03:00, comme STRAT-09. Mêmes positions."""
import datetime as dt, json
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pandas as pd
import analyse_lot3 as a

cfg = a.pap.Config(a.S09 / "config_week_end09.json")
p = pd.read_csv(a.ICI / "resultats/positions14_dev.csv"); p = p[p.groupe == "act"]


def rejouer(x):
    src, c = a.SourceCache(), a.c14.calendrier_nuit(dt.date.fromisoformat(x.periode))
    src.limite = a.c14.calendrier_nuit(a.FIN_DEV14)["sortie"]
    t = c["decision"] + dt.timedelta(minutes=3)
    entree = float(src.contrat(x.symbole, "1m", t, t).open.iloc[0])
    m = pd.concat([src.marque(x.symbole, "1m", t, c["decision"] + dt.timedelta(minutes=59)),
                   a.pap.Source.marque(src, x.symbole, "1h", c["decision"] + a.H, c["sortie"] - a.H)]).sort_index()
    st = a.pap.chercher_stop(m, x.sens, entree * (1 - x.sens * 1.5 * x.sigma))
    if st:
        _, b, s = st; g = cfg.g_stop
    else:
        b = s = float(a.pap.Source.contrat(src, x.symbole, "1h", c["sortie"], c["sortie"]).open.iloc[0]); g = cfg.g_sortie
    co = 2 * cfg.frais + cfg.g_entree + g
    return {"periode": x.periode, "symbole": x.symbole, "stop": bool(st), "brut": x.sens * (b / entree - 1), "net_stresse": x.sens * (s / entree - 1) - co + x.financement}


with ThreadPoolExecutor(2) as ex:
    r = pd.DataFrame(ex.map(rejouer, p.itertuples()))
r.to_csv(a.ICI / "resultats/retard14.csv", index=False)
n = r.groupby("periode").net_stresse.sum() / 6
v = np.r_[n.to_numpy(), np.zeros(99 - len(n))]
res = {"positions": len(r), "stops": int(r.stop.sum()), "brut_moyen": float(r.brut.mean()), "net_moyen": float(r.net_stresse.mean()), "somme_nette": float(n.sum()), "ic90": a.ic90(v),
       "brut_moyen_sans_AXTI_0730": [float(r[~((r.symbole == "AXTIUSDT") & (r.periode == "2026-07-30"))].brut.mean()), float(p[~((p.symbole == "AXTIUSDT") & (p.periode == "2026-07-30"))].brut_base.mean())]}
(a.ICI / "resultats/retard14.json").write_text(json.dumps(res, indent=1)); print(res)
print(r[r.symbole == "AXTIUSDT"], p[p.symbole == "AXTIUSDT"][["periode", "brut_base", "statut"]])
