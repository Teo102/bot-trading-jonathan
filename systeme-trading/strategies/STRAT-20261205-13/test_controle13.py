"""Tests synthétiques du contrôle de STRAT-13 (aucun réseau)."""
import pandas as pd
import controle_bybit13 as c


def test_jeton():
    assert c.jeton("BTCUSDT") == "BTC" and c.jeton("1000PEPEUSDT") == "PEPE" and c.jeton("SHIB1000USDT") == "SHIB"
    assert c.jeton("1000000MOGUSDT") == "MOG" and c.jeton("A8USDT") == "A8"


def test_exclusions():
    assert c.exclu("USDCUSDT") and c.exclu("BTCDOMUSDT") and c.exclu("TSLAUSDT", frozenset({"TSLAUSDT"})) and not c.exclu("WIFUSDT")


def test_classe_fenetre_30_jours():
    L = pd.Timestamp("2024-03-01")
    assert c.classe(L, []) == "propre"
    assert c.classe(L, [(pd.Timestamp("2024-03-20"), pd.Timestamp("2025-01-01"))]) == "commune"
    assert c.classe(L, [(pd.Timestamp("2024-04-15"), pd.Timestamp("2025-01-01"))]) == "propre"     # cotée 45 jours après
    assert c.classe(L, [(pd.Timestamp("2022-01-01"), pd.Timestamp("2023-12-01"))]) == "propre"     # retirée 91 jours avant
    assert c.classe(L, [(pd.Timestamp("2022-01-01"), pd.Timestamp("2026-01-01"))]) == "commune"    # déjà cotée et vivante


def test_eligibles_age_veille_liquidite_et_plafond():
    jours = pd.date_range("2024-01-01", periods=80, freq="D")
    vol = {f"S{i}USDT": pd.Series(25e6 + i * 1e6, index=jours) for i in range(8)}
    vol["PETITUSDT"] = pd.Series(5e6, index=jours)
    L = {s: jours[0] for s in vol}
    assert c.eligibles(vol, L, jours[5]) == []                                     # âge 5 jours
    e = c.eligibles(vol, L, jours[10])
    assert len(e) == 6 and e[0] == "S7USDT" and "PETITUSDT" not in e
    vol["S7USDT"].loc[jours[9]] = 0.0                                              # pas de volume la veille
    assert "S7USDT" not in c.eligibles(vol, L, jours[10])
    assert c.eligibles(vol, L, jours[61]) == []                                    # âge 61 jours


def test_compter_lignes_et_semaines():
    jours = pd.date_range("2024-01-01", periods=80, freq="D")
    vol = {"AUSDT": pd.Series(30e6, index=jours)}
    n, r = c.compter(vol, {"AUSDT": jours[0]}, jours)
    assert r["lignes"] == 54 and r["jours_avec_nom"] == 54 and r["semaines_avec_position"] >= 8   # âges 7 à 60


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
