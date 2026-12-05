#!/usr/bin/env python3
"""Contrôle sans rendement de STRAT-20261205-14 (fiche § 4), lancé sur accord de Jonathan et Téo le 05/12/2026.

Lit, pour chaque nuit comptée, le prix du perpétuel à la clôture de 16:00 New York et à la décision de 03:00, plus les
clôtures des jours ouvrés précédents pour σ : le mouvement qui DÉFINIT le signal. Aucun prix après la décision d'une nuit
n'entre dans le calcul de cette nuit (coupe systématique, test avec prix empoisonnés), et les données s'arrêtent à la
dernière décision. Aucune issue, aucun rendement.

Usage : python -I -B controle_nuit14.py [--sorties resultats]
"""
import argparse, datetime as dt, json, sys
from pathlib import Path
import numpy as np, pandas as pd

ICI = Path(__file__).resolve().parent
sys.path.insert(0, str(ICI.parent / "STRAT-20261119-09"))
import controle_week_end09 as ctl          # ny, sigma, couper, bougies, get (fonctions testées de STRAT-09)

K_SIGMA, K_POS, MAX_GRAPPE, SEUIL_VOLUME_NUIT = 0.75, 6, 3, 0.5e6
UNIVERS_09 = ["CRCLUSDT", "DRAMUSDT", "GOOGLUSDT", "INTCUSDT", "MSTRUSDT", "MUUSDT", "NVDAUSDT", "QQQUSDT", "SNDKUSDT", "SOXLUSDT", "SPCXUSDT", "SPYUSDT"]
RETIRES = {"SOXSUSDT", "EWYUSDT", "KORUUSDT", "SKHYUSDT", "SNXXUSDT"}          # décisions de STRAT-09 (inverse, Corée, doublon)
GRAPPE = {"DRAMUSDT", "INTCUSDT", "MUUSDT", "NVDAUSDT", "SNDKUSDT", "SOXLUSDT"}
TEMOINS = ["BTCUSDT", "ETHUSDT"]
# Jours sans séance pleine du NYSE en 2026 (page officielle lue le 23/11/2026) : fériés et séances courtes
SANS_SEANCE_PLEINE = {dt.date(2026, 1, 1), dt.date(2026, 1, 19), dt.date(2026, 2, 16), dt.date(2026, 4, 3), dt.date(2026, 5, 25),
                      dt.date(2026, 6, 19), dt.date(2026, 7, 3), dt.date(2026, 9, 7), dt.date(2026, 11, 26), dt.date(2026, 11, 27),
                      dt.date(2026, 12, 24), dt.date(2026, 12, 25)}
PREMIER_JOUR, DERNIER_JOUR = dt.date(2026, 2, 2), dt.date(2026, 12, 3)          # nuits du lundi au jeudi, décision le lendemain
FIN_DEV = dt.date(2026, 7, 31)


def nuits():
    d = PREMIER_JOUR
    while d <= DERNIER_JOUR:
        lendemain = d + dt.timedelta(days=1)
        if d.weekday() <= 3 and d not in SANS_SEANCE_PLEINE and lendemain not in SANS_SEANCE_PLEINE:
            yield d
        d += dt.timedelta(days=1)


def calendrier_nuit(d):
    l = d + dt.timedelta(days=1)
    return {"cloture": ctl.ny(d, 16), "decision": ctl.ny(l, 3), "ouverture": ctl.ny(l, 9, 30), "sortie": ctl.ny(l, 10)}


def evenement(df, d, k=K_SIGMA):
    c = calendrier_nuit(d)
    df = ctl.couper(df, c["decision"])
    p0, p1 = df["open"].get(c["cloture"]), df["open"].get(c["decision"])
    s = ctl.sigma(df, d, "act")                              # 20 rendements entre jours ouvrés à 16:00, lundi exclu, ≤ clôture de d
    if p0 is None or p1 is None or s is None or s <= 0:
        return None
    m = p1 / p0 - 1
    return {"rapport": abs(m) / s, "signal": abs(m) >= k * s, "sens": -1 if m > 0 else 1}


def plafonner(sig, k=K_POS, grappe=GRAPPE, max_grappe=MAX_GRAPPE):
    pris, n_g = [], 0
    for s, r in sorted(sig, key=lambda x: (-x[1], x[0])):
        if len(pris) >= k:
            break
        if s in grappe:
            if n_g >= max_grappe:
                continue
            n_g += 1
        pris.append(s)
    return pris


def volume_nuit(df, jours):
    v = [df.loc[(df.index >= calendrier_nuit(d)["cloture"]) & (df.index < calendrier_nuit(d)["decision"]), "qv"] for d in jours]
    v = pd.concat(v) if v else pd.Series(dtype=float)
    return float(v.median()) if len(v) else 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sorties", default=str(ICI / "resultats"))
    ap.add_argument("--retirer", default="", help="symboles retirés en plus, séparés par des virgules (proposition de nettoyage)")
    a = ap.parse_args()
    retires_en_plus = {x for x in a.retirer.split(",") if x}
    debut = dt.datetime.now(dt.timezone.utc)
    N = list(nuits())
    coupure = calendrier_nuit(N[-1])["decision"]
    ex = ctl.get(f"{ctl.FAPI}/fapi/v1/exchangeInfo", None)
    actions = sorted(x["symbol"] for x in ex["symbols"] if x.get("underlyingType") == "EQUITY" and x.get("status") == "TRADING"
                     and x.get("quoteAsset") == "USDT")
    huit = [d for d in N if d > DERNIER_JOUR - dt.timedelta(weeks=8)]
    d8 = calendrier_nuit(huit[0])["cloture"] - dt.timedelta(hours=1)
    vols = {s: volume_nuit(ctl.bougies(s, d8, coupure), huit) for s in actions if s not in RETIRES | retires_en_plus}
    ajouts = sorted(s for s, v in vols.items() if v >= SEUIL_VOLUME_NUIT and s not in UNIVERS_09)
    univers = sorted(set(UNIVERS_09) | set(ajouts))
    d0 = ctl.ny(PREMIER_JOUR - dt.timedelta(days=75), 0)
    data = {s: ctl.bougies(s, d0, coupure) for s in univers + TEMOINS}
    lignes = []
    for d in N:
        L = {"nuit": str(d), "bloc": "developpement" if d <= FIN_DEV else "validation"}
        ev = {s: evenement(data[s], d) for s in univers}
        ev = {s: x for s, x in ev.items() if x is not None}
        sig = [(s, x["rapport"]) for s, x in ev.items() if x["signal"]]
        pris = plafonner(sig)
        ach = sum(1 for s in pris if ev[s]["sens"] > 0)
        tm = {s: evenement(data[s], d) for s in TEMOINS}
        L.update({"eligibles": len(ev), "signaux": len(sig), "positions": len(pris), "achats": ach,
                  "part_meme_sens": max(ach, len(pris) - ach) / len(pris) if pris else None,
                  "temoin_signaux": sum(1 for x in tm.values() if x and x["signal"])})
        lignes.append(L)
    df = pd.DataFrame(lignes)
    res = {"genere_utc": debut.strftime("%Y-%m-%dT%H:%M:%SZ"), "retires_en_plus": sorted(retires_en_plus), "coupure_donnees_utc": str(coupure), "k": K_SIGMA,
           "regle": "mouvement définissant le signal seulement ; aucun prix après la décision ; aucun rendement",
           "univers": univers, "ajouts_par_liquidite_de_nuit": {s: round(vols[s]) for s in ajouts},
           "volumes_de_nuit_univers_09": {s: round(vols.get(s, 0)) for s in UNIVERS_09},
           "nuits": len(df), "par_bloc": {}}
    for b, g in df.groupby("bloc"):
        res["par_bloc"][b] = {"nuits": len(g), "signaux_par_nuit": round(float(g.signaux.mean()), 2),
                              "positions_par_nuit": round(float(g.positions.mean()), 2), "nuits_sans_signal": int((g.signaux == 0).sum()),
                              "nuits_avec_position": int((g.positions > 0).sum()), "positions_total": int(g.positions.sum()),
                              "part_meme_sens_mediane": round(float(g.part_meme_sens.dropna().median()), 3) if g.part_meme_sens.notna().any() else None,
                              "temoin_signaux_par_nuit": round(float(g.temoin_signaux.mean()), 2)}
    res["signaux_par_nuit_ensemble"] = round(float(df.signaux.mean()), 2)
    res["exigence_1_5_signal_par_nuit"] = bool(df.signaux.mean() >= 1.5)
    res["projection_positions_52_semaines"] = round(float(df.positions.mean()) * 4 * 52)
    res["duree_s"] = round((dt.datetime.now(dt.timezone.utc) - debut).total_seconds(), 1)
    out = Path(a.sorties)
    out.mkdir(parents=True, exist_ok=True)
    h = debut.strftime("%Y%m%dT%H%M%SZ")
    (out / f"controle_nuit_{h}.json").write_text(json.dumps(res, indent=1, ensure_ascii=False))
    df.to_csv(out / f"controle_nuits_{h}.csv", index=False)
    (out / f"univers_nuit_{h}.txt").write_text("\n".join(univers) + "\n")
    print(json.dumps({k: res[k] for k in ("univers", "nuits", "par_bloc", "signaux_par_nuit_ensemble", "exigence_1_5_signal_par_nuit",
                                          "projection_positions_52_semaines", "duree_s")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
