"""Tests synthétiques du moteur de STRAT-13 (aucune donnée réelle, aucun réseau)."""
import json, tempfile
from pathlib import Path
import numpy as np, pandas as pd
import moteur_bybit13 as m

CFG = {"couts": {"frais_preneur_par_cote": 0.00055, "glissement_par_cote": 0.0005}, "stop": {"niveau": 0.30}}
IDX = pd.date_range("2024-01-01", "2024-03-31", freq="h")


def serie(p0=100.0, pente=0.0, haut=None):
    o = p0 * (1 + pente) ** np.arange(len(IDX))
    d = pd.DataFrame({"open": o, "clot": o, "marque_haut": o * 1.001, "marque_bas": o * 0.999}, index=IDX)
    if haut:
        for t, v in haut.items():
            d.loc[t, "marque_haut"] = v
    return d


def test_ligne_short_sans_stop_et_financement():
    hs = {"X": serie(100, -0.0001)}
    t_in, t_out = pd.Timestamp("2024-01-08 01:00"), pd.Timestamp("2024-01-15 01:00")
    fin = {"X": pd.Series([0.001, 0.002], index=pd.to_datetime(["2024-01-08 08:00", "2024-01-20 00:00"]))}
    r = m.jouer_ligne(hs, fin, "X", -1, t_in, t_out, 1 / 84, m.Couts(CFG))
    attendu = -1 * (hs["X"].at[t_out, "open"] / hs["X"].at[t_in, "open"] - 1) / 84
    assert r["statut"] == "semaine" and abs(r["pnl_prix"] - attendu) < 1e-15
    assert abs(r["financement"] - 0.001 / 84) < 1e-15                     # le short reçoit le taux positif de la semaine seulement


def test_stop_base_et_stresse():
    t = pd.Timestamp("2024-01-10 05:00")
    d = serie(100)
    d.loc[t, "open"] = 120.0
    d.loc[t, "marque_haut"] = 150.0
    hs = {"X": d}
    t_in, t_out = pd.Timestamp("2024-01-08 01:00"), pd.Timestamp("2024-01-15 01:00")
    rb = m.jouer_ligne(hs, {}, "X", -1, t_in, t_out, 1.0, m.Couts(CFG))
    rs = m.jouer_ligne(hs, {}, "X", -1, t_in, t_out, 1.0, m.Couts(CFG, stress=True))
    assert rb["statut"] == "stop" and abs(rb["pnl_prix"] - -(130 * 1.003 / 100 - 1)) < 1e-12      # pire du niveau (130) et de l'ouverture (120)
    assert abs(rs["pnl_prix"] - -(0.5 * (130 + 150) * 1.003 / 100 - 1)) < 1e-12                    # mi-chemin vers le plus haut de marque
    assert rs["cout_sortie_force"] > 0


def test_delistage_en_cours_de_semaine():
    d = serie(100)
    d = d[d.index <= pd.Timestamp("2024-01-11 10:00")]
    r = m.jouer_ligne({"X": d}, {}, "X", -1, pd.Timestamp("2024-01-08 01:00"), pd.Timestamp("2024-01-15 01:00"), 1.0, m.Couts(CFG))
    assert r["statut"] == "delistage" and r["cout_sortie_force"] > 0


def test_cohorte_couverture_et_rotation():
    hs = {"A": serie(10), "B": serie(20), m.BTC: serie(40000)}
    jours = [pd.Timestamp("2024-01-08"), pd.Timestamp("2024-01-15"), pd.Timestamp("2024-01-22")]
    sel = {jours[0]: ["A", "B"], jours[1]: ["A"], jours[2]: []}
    s, l = m.jouer_cohorte(jours, sel, hs, {}, m.Couts(CFG))
    k = 0.00055 + 0.0005
    assert abs(s.loc[0, "cout"] - (4 / 84) * k) < 1e-12                   # entrée : 2 shorts de 1/84 et BTC pour 2/84
    l0 = l[l.jour == jours[0]]
    assert abs(l0[l0.symbole == m.BTC].iloc[0]["valeur_fin"] - 2 / 84) < 1e-12
    # semaine 2 : B sort, BTC passe de 2/84 à 1/84, A reste (prix plats : aucun coût sur A)
    assert abs(s.loc[1, "cout"] - (1 / 84 + 1 / 84) * k) < 1e-12
    assert s.loc[2, "shorts"] == 0 and abs(s.loc[2, "cout"] - (2 / 84) * k) < 1e-12   # tout est soldé, plus le solde final nul


def test_sept_cohortes_calendrier():
    hs = {"A": serie(10), m.BTC: serie(40000)}
    jours = pd.date_range("2024-01-08", "2024-01-21")
    sel = {d: ["A"] for d in jours}
    s, l = m.jouer_sept_cohortes(sel, hs, {}, m.Couts(CFG), jours[0], jours[-1])
    assert sorted(s.cohorte.unique()) == list(range(7)) and len(s) == 14
    assert s.groupby("semaine").size().tolist() == [7, 7]


def test_bootstrap_deterministe():
    x = np.r_[np.full(50, 0.01), np.full(50, -0.005)]
    a = m.bootstrap_moyenne(x, 4, 2000, 20261205)
    assert a == m.bootstrap_moyenne(x, 4, 2000, 20261205) and a[0] < x.mean() < a[1]


def test_gel_refuse_une_modification():
    d = Path(tempfile.mkdtemp())
    (d / "f.csv").write_text("a\n")
    cfg = {"statut": "figee", "references_sha256": {"f.csv": "0" * 64}}
    (d / "c.json").write_text(json.dumps(cfg))
    ici = m.ICI
    try:
        m.ICI = d
        m.verifier_gel(d / "c.json")
        assert False
    except AssertionError as e:
        assert "empreinte" in str(e)
    finally:
        m.ICI = ici


if __name__ == "__main__":
    import traceback
    noms = [n for n in sorted(globals()) if n.startswith("test_")]
    e = 0
    for n in noms:
        try:
            globals()[n]()
        except Exception:
            e += 1
            print("ÉCHEC", n)
            traceback.print_exc()
    print(f"{len(noms) - e}/{len(noms)} tests verts")
    raise SystemExit(1 if e else 0)
