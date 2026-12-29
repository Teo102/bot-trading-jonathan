"""Tests synthétiques : aucun appel réseau, aucun prix réel."""
import datetime as dt
import numpy as np, pandas as pd
import analyse_lot3 as a

CFG = a.pap.Config(a.S09 / "config_week_end09.json")


class Faux:
    """Prix plat à 100, bruit en semaine, écart de +10 % pendant la fermeture, puis retour d'une part `rev` à la réouverture."""
    def __init__(s, d, cal, rev, pic=None):
        s.c, s.rev, s.pic = cal, rev, pic
        idx = pd.date_range(dt.datetime(2025, 11, 1), s.c["sortie"] + dt.timedelta(hours=3), freq="h")
        p = pd.Series(100 + np.random.default_rng(1).normal(0, 1, len(idx)), idx)
        p[p.index == s.c["cloture"]] = 100
        p[p.index > s.c["cloture"]] = 110
        p[p.index >= s.c["sortie"]] = 110 - 10 * rev
        s.df = pd.DataFrame({"open": p, "high": p, "low": p})
    def contrat(s, sym, i, d, f):
        if i == "1m":
            return pd.DataFrame({"open": [110.0], "high": [110.0], "low": [110.0]}, index=[pd.Timestamp(d)])
        return s.df[(s.df.index >= d) & (s.df.index <= f)]
    def marque(s, sym, i, d, f):
        m = s.contrat(sym, i, d, f).copy()
        if s.pic and i == "1h":
            m.loc[m.index == s.c["sortie"] - a.H, "high"] = s.pic
        return m
    def financement(s, *x): return []


D = dt.date(2026, 7, 7)
CAL = a.c14.calendrier_nuit(D)


def test_vente_apres_hausse_et_couts():
    src = Faux(D, CAL, .5)
    e = a.evt14(src.df, D)
    assert e["signal"] and e["sens"] == -1 and abs(e["M"] - .10) < 1e-9
    p = a.jouer14(CFG, src, "X", e, D)
    assert p["statut"] == "sortie" and abs(p["brut_base"] - 5 / 110) < 1e-9
    assert abs(p["brut_base"] - p["net_base"] - .0025) < 1e-12 and abs(p["brut_base"] - p["net_couts_doubles"] - .005) < 1e-12


def test_stop_stresse_plus_severe():
    src = Faux(D, CAL, .5, pic=130.0)
    p = a.jouer14(CFG, src, "X", a.evt14(src.df, D), D)
    assert p["statut"] == "stop" and p["net_stressee"] < p["net_base"] < 0 and abs(p["contraire"] + 20 / 110) < 1e-9


def test_signal_aveugle_a_la_suite():
    x, y = a.evt14(Faux(D, CAL, .5).df, D), a.evt14(Faux(D, CAL, -9).df, D)
    assert x == y


def test_validation_fermee():
    try:
        a.rejouer14(CFG, None, [dt.date(2026, 8, 3)])
    except AssertionError:
        return
    raise SystemExit("la validation aurait dû rester fermée")


def test_mots_du_bilan():
    P = pd.DataFrame([{"periode": str(i), "groupe": "act", "symbole": f"S{i%10}", "sens": 1, "M": -.05, "statut": "sortie", "contraire": -.01, "financement": 0.0,
                       "brut_base": b, "net_base": b - .0025, "net_stressee": b - .0025, "net_couts_doubles": b - .005} for i, b in enumerate([.02, .03] * 20)])
    E = pd.DataFrame([{"periode": str(i), "groupe": "act", "M": (-1) ** i * .05 + i * 1e-4, "suite": -(-1) ** i * .02, "signal": True} for i in range(40)])
    assert a.bilan(P, E, range(40))["mot"] == "vivant"
    Q = P.assign(brut_base=-P.brut_base, net_base=-P.net_base, net_stressee=-P.net_stressee, net_couts_doubles=-P.net_couts_doubles)
    assert a.bilan(Q, E, range(40))["mot"] == "mort"
    assert a.bilan(P, E, range(40))["pente_tous_evenements"]["pente"] < 0


if __name__ == "__main__":
    T = [f for n, f in list(globals().items()) if n.startswith("test_")]
    for f in T: f()
    print(f"{len(T)}/{len(T)} tests verts")
