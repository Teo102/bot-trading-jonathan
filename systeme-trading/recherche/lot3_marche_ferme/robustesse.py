#!/usr/bin/env python3
"""Solidité des lectures : retrait d'une période ou d'un contrat, moitiés, seuil de rentabilité, puissance. Lit resultats/ seulement."""
import json
from pathlib import Path
import numpy as np, pandas as pd
R = Path(__file__).resolve().parent / "resultats"
out = {}
for nom, f, n in (("strat09", "positions09.csv", 24), ("strat14_dev", "positions14_dev.csv", 99)):
    p = pd.read_csv(R / f); p = p[~p.groupe.str.startswith("temoin")]
    b, s = p.groupby("periode").brut_base.agg(["sum", "size"]), p.groupby("periode").net_stressee.sum() / 6
    sans_per = [(b["sum"].sum() - x["sum"]) / (len(p) - x["size"]) for _, x in b.iterrows()]
    sans_c = p.groupby("symbole").apply(lambda g: p.drop(g.index).brut_base.mean())
    per = sorted(p.periode.unique()); mil = per[len(per) // 2]
    z = np.r_[s.to_numpy(), np.zeros(n - len(s))]
    cout = float((p.brut_base + p.financement - p.net_base).mean())
    out[nom] = {"brut_moyen": float(p.brut_base.mean()), "brut_moyen_sans_une_periode": [min(sans_per), max(sans_per)],
        "brut_moyen_sans_un_contrat": [float(sans_c.min()), float(sans_c.max())],
        "moities": {"avant " + mil: float(p[p.periode < mil].brut_base.mean()), "depuis " + mil: float(p[p.periode >= mil].brut_base.mean())},
        "somme_nette_sans_meilleure_periode": float(s.sum() - s.max()), "somme_nette_sans_pire_periode": float(s.sum() - s.min()),
        "cout_moyen": cout, "ecart_abs_moyen": float(p.M.abs().mean()), "part_a_reprendre_pour_payer_les_couts": cout / float(p.M.abs().mean()),
        "part_positions_ecart_sup_3x_cout": float((p.M.abs() > .0075).mean()),
        "positions_ecart_prolonge": float((p.brut_base < 0).mean()), "moyenne_par_periode": float(z.mean()), "ecart_type_par_periode": float(z.std(ddof=1)), "t": float(z.mean() / z.std(ddof=1) * n ** .5),
        "groupes": {g: [len(x), float(x.brut_base.mean()), float(x.net_stressee.mean())] for g, x in p.groupby("groupe")}}
(R / "robustesse.json").write_text(json.dumps(out, indent=1, ensure_ascii=False)); print(json.dumps(out, indent=1, ensure_ascii=False))
