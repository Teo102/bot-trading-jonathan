"""Tests synthétiques du contrôle de STRAT-14 : calendrier des nuits, non-anticipation, plafond de la grappe."""
import datetime as dt
import numpy as np, pandas as pd
import controle_nuit14 as c


def test_nuits_du_lundi_au_jeudi_sans_veille_de_ferie():
    N = list(c.nuits())
    assert all(d.weekday() <= 3 for d in N)
    assert dt.date(2026, 4, 2) not in N                 # jeudi, lendemain Good Friday
    assert dt.date(2026, 11, 25) not in N and dt.date(2026, 11, 26) not in N
    assert dt.date(2026, 2, 16) not in N and dt.date(2026, 2, 17) in N


def test_heures_hiver_et_ete():
    h = c.calendrier_nuit(dt.date(2026, 12, 1))
    assert h["cloture"] == dt.datetime(2026, 12, 1, 21) and h["decision"] == dt.datetime(2026, 12, 2, 8) and h["sortie"] == dt.datetime(2026, 12, 2, 15)
    e = c.calendrier_nuit(dt.date(2026, 7, 7))
    assert e["cloture"] == dt.datetime(2026, 7, 7, 20) and e["decision"] == dt.datetime(2026, 7, 8, 7)


def serie():
    idx = pd.date_range("2026-07-01", "2026-12-10", freq="h")
    rng = np.random.default_rng(3)
    p = 100 * np.exp(np.cumsum(rng.normal(0, 0.004, len(idx))))
    return pd.DataFrame({"open": p, "qv": 1e6}, index=idx)


def test_non_anticipation():
    d = dt.date(2026, 12, 1)
    df = serie()
    e1 = c.evenement(df, d)
    df2 = df.copy()
    df2.loc[df2.index > c.calendrier_nuit(d)["decision"], "open"] = 1e9
    assert e1 == c.evenement(df2, d) and e1 is not None


def test_signal_force():
    d = dt.date(2026, 12, 1)
    df = serie()
    h = c.calendrier_nuit(d)
    s = c.ctl.sigma(df, d, "act")
    df.loc[h["decision"], "open"] = df.loc[h["cloture"], "open"] * (1 - 2 * s)
    e = c.evenement(df, d)
    assert e["signal"] and e["sens"] == 1 and abs(e["rapport"] - 2) < 1e-9


def test_plafond_grappe():
    sig = [("MUUSDT", 3), ("NVDAUSDT", 2.9), ("INTCUSDT", 2.8), ("SOXLUSDT", 2.7), ("SPYUSDT", 1), ("QQQUSDT", 0.9)]
    assert c.plafonner(sig) == ["MUUSDT", "NVDAUSDT", "INTCUSDT", "SPYUSDT", "QQQUSDT"]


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
