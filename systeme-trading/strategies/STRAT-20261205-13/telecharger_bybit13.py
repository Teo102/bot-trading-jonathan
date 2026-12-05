#!/usr/bin/env python3
"""Téléchargement réduit des données de STRAT-13 (fiche § 2), après le contrôle sans rendement.

Ne télécharge que ce que le test utilisera : pour chaque contrat éligible au moins un jour (règles de STRAT-06-bis,
cotations propres et communes, faux nouveaux noms exclus), les bougies 1 h, le prix de marque 1 h et le financement
de sa cotation à 75 jours après ; et pour BTCUSDT (couverture), les mêmes séries sur toute la période.
Les fichiers sont compressés (gzip) et écrits sans être lus. Aucun calcul de rendement.

--estimer : recompte les contrats éligibles (volumes seulement) et estime le disque, sans rien télécharger d'autre.
Refus de démarrer, ou arrêt, sous 300 Mo libres.
Usage (serveur) : python -B telecharger_bybit13.py --audit audit.json --cotations cotations.csv --faux faux.csv --sorties DIR [--estimer]
"""
import argparse, csv, datetime as dt, gzip, json, shutil, time
from pathlib import Path
import pandas as pd, requests
import controle_bybit13 as c

API = "https://api.bybit.com"
DISQUE_MIN = 300e6
OCTETS_LIGNE = 22          # ligne de bougie compressée, ordre de grandeur mesuré sur la collecte des options (gzip)
FENETRE = 75


def get(s, chemin, p):
    for essai in range(5):
        try:
            r = s.get(API + chemin, params=p, timeout=30).json()
            time.sleep(0.12)
            return (r.get("result") or {}).get("list") or []
        except Exception:  # noqa: BLE001
            time.sleep(2 + 3 * essai)
    raise RuntimeError(f"Bybit injoignable : {chemin} {p}")


def bougies(s, chemin, sym, debut, fin):
    out, fin_p = [], fin
    while fin_p >= debut:
        lst = get(s, chemin, {"category": "linear", "symbol": sym, "interval": "60", "start": debut, "end": fin_p, "limit": 1000})
        if not lst:
            break
        out += lst
        fin_p = min(int(x[0]) for x in lst) - 3_600_000
        if len(lst) < 1000:
            break
    return sorted({int(x[0]): x for x in out}.values(), key=lambda x: int(x[0]))


def financement(s, sym, debut, fin):
    out, fin_p = [], fin
    while fin_p >= debut:
        lst = get(s, "/v5/market/funding/history", {"category": "linear", "symbol": sym, "startTime": debut, "endTime": fin_p, "limit": 200})
        if not lst:
            break
        out += lst
        fin_p = min(int(x["fundingRateTimestamp"]) for x in lst) - 1
        if len(lst) < 200:
            break
    return sorted({int(x["fundingRateTimestamp"]): x for x in out}.values(), key=lambda x: int(x["fundingRateTimestamp"]))


def ecrire(chemin, entetes, lignes):
    with gzip.open(chemin, "wt", newline="") as g:
        w = csv.writer(g)
        w.writerow(entetes)
        w.writerows(lignes)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audit", required=True)
    ap.add_argument("--cotations", required=True)
    ap.add_argument("--faux", required=True)
    ap.add_argument("--sorties", required=True)
    ap.add_argument("--estimer", action="store_true")
    a = ap.parse_args()
    out = Path(a.sorties)
    out.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(out).free < DISQUE_MIN:
        raise SystemExit("refus : moins de 300 Mo libres")
    vie = json.loads(Path(a.audit).read_text())["bybit"]["vie"]
    cot = pd.read_csv(a.cotations, parse_dates=["cotation"])
    faux = set(pd.read_csv(a.faux).symbole)
    cot = cot[~cot.symbole.isin(faux)]
    s = requests.Session()
    vol, L = {}, {}
    for sym in cot.symbole:
        x = c.bybit_volumes(sym, vie[sym]["premier_jour_archive"], s)
        if x is not None and (x > 0).any():
            vol[sym], L[sym] = x, x[x > 0].index.min()
    jours = pd.date_range(c.DEBUT, c.FIN, freq="D")
    classes = dict(zip(cot.symbole, cot.classe))
    elig = set()
    for cl in ("propre", "commune"):
        sub = {k: v for k, v in vol.items() if classes.get(k) == cl}
        for d in jours:
            elig |= set(c.eligibles(sub, {k: L[k] for k in sub}, d))
    h_btc = int((c.FIN - c.DEBUT).total_seconds() // 3600)
    lignes = len(elig) * FENETRE * 24 * 2 + h_btc * 2
    R = {"genere_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "faux_nouveaux_noms_exclus": sorted(faux),
         "contrats_eligibles_au_moins_un_jour": len(elig), "propres": sum(1 for k in elig if classes.get(k) == "propre"),
         "disque_estime_mo": round(lignes * OCTETS_LIGNE / 1e6, 1), "disque_libre_mo": round(shutil.disk_usage(out).free / 1e6)}
    (out / "plan_telechargement.json").write_text(json.dumps({**R, "contrats": sorted(elig), "cotation": {k: str(L[k].date()) for k in elig}}, indent=1))
    print(json.dumps(R, ensure_ascii=False))
    if a.estimer:
        return
    for sym in sorted(elig) + ["BTCUSDT"]:
        if shutil.disk_usage(out).free < DISQUE_MIN:
            raise SystemExit("arrêt : moins de 300 Mo libres")
        if (out / f"{sym}_financement.csv.gz").exists():
            continue
        if sym == "BTCUSDT":
            d0, d1 = int((c.DEBUT - pd.Timedelta(days=2)).timestamp() * 1000), int((c.FIN + pd.Timedelta(days=8)).timestamp() * 1000)
        else:
            d0 = int((L[sym] - pd.Timedelta(days=1)).timestamp() * 1000)
            d1 = int((L[sym] + pd.Timedelta(days=FENETRE)).timestamp() * 1000)
        ecrire(out / f"{sym}_1h.csv.gz", ["debut_ms", "ouv", "haut", "bas", "clot", "volume", "turnover"], bougies(s, "/v5/market/kline", sym, d0, d1))
        ecrire(out / f"{sym}_marque_1h.csv.gz", ["debut_ms", "ouv", "haut", "bas", "clot"], bougies(s, "/v5/market/mark-price-kline", sym, d0, d1))
        f = financement(s, sym, d0, d1)
        ecrire(out / f"{sym}_financement.csv.gz", ["horodatage_ms", "taux"], [(x["fundingRateTimestamp"], x["fundingRate"]) for x in f])


if __name__ == "__main__":
    main()
