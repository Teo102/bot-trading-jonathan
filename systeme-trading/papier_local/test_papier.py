"""Tests synthétiques du lanceur : aucun appel réseau."""
import datetime as dt, tempfile
from pathlib import Path
import numpy as np, pandas as pd
import papier as p, paper_week_end09 as pap


class Faux:
    demandes = []
    def contrat(s, sym, i, d, f):
        s.demandes.append(f)
        idx = pd.date_range(d, f, freq="h")
        x = 100 + np.random.default_rng(2).normal(0, 1, len(idx))
        return pd.DataFrame({"open": x, "high": x, "low": x}, index=idx)


CARNET = lambda s: {"bids": [["99.9", "10"]], "asks": [["100.1", "10"]]}
lire = lambda d, f: pap.Ajout(Path(d) / f, [], []).lire()


def test_nuit_ecrite_une_fois_sans_prix_apres_decision():
    with tempfile.TemporaryDirectory() as d:
        t, src = dt.datetime(2026, 12, 30, 8, 2), Faux()
        for _ in range(2):
            p.collecter14(t, src, CARNET, Path(d))
        assert [x["statut"] for x in lire(d, "passages14.csv")] == ["ecrit"]
        assert len(lire(d, "carnets14.csv")) == 36 == len(lire(d, "signaux14.csv"))
        assert max(src.demandes) == dt.datetime(2026, 12, 30, 8)


def test_nuit_ratee_notee_et_ferie_saute():
    with tempfile.TemporaryDirectory() as d:
        p.collecter14(dt.datetime(2027, 1, 5, 12), Faux(), CARNET, Path(d))
        L = lire(d, "passages14.csv")
        assert {x["statut"] for x in L} == {"manque"} and [x["nuit"] for x in L] == ["2026-12-29", "2026-12-30", "2027-01-04"]


def test_gel_intact_et_gel_modifie_refuse():
    p.verifier_gel()
    vrai, p.SHA_CONFIG = p.SHA_CONFIG, "0"
    try:
        p.verifier_gel()
    except SystemExit:
        return
    finally:
        p.SHA_CONFIG = vrai
    raise SystemExit("une configuration modifiée aurait dû être refusée")


if __name__ == "__main__":
    T = [f for n, f in list(globals().items()) if n.startswith("test_")]
    for f in T: f()
    print(f"{len(T)}/{len(T)} tests verts")
