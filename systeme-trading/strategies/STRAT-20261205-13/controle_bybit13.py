#!/usr/bin/env python3
"""Contrôle sans rendement de STRAT-20261205-13 (STRAT-06-ter, fiche § 4), lancé sur accord de Jonathan et Téo le 05/12/2026.

AUCUN PRIX LU : seuls les volumes en USDT (turnover) des bougies journalières de Bybit et les dates de vie des perpétuels
de Binance sont utilisés. Le script compte, jour par jour, les noms éligibles selon les règles de STRAT-06-bis (âge de 7 à
60 jours, volume la veille, médiane du volume depuis la cotation sur 30 jours au plus ≥ 20 M USDT, 6 noms au plus) pour
les cotations propres à Bybit (aucun perpétuel USDT du même jeton chez Binance pendant les 30 jours autour de la cotation
chez Bybit) et, à part, pour les cotations communes.

Limites déclarées : appariement des jetons par le nom normalisé (préfixes et suffixes 1000 retirés) ; renommages non encore
rapprochés par les annonces (leçon L9) ; exclusions des stablecoins, indices et contrats non crypto par le nom.
Usage (serveur) : python -B controle_bybit13.py --audit audit.json --cache /root/cache_binance_vision --sorties resultats
"""
import argparse, datetime as dt, json, re, sys, time
from pathlib import Path
import numpy as np, pandas as pd

ICI = Path(__file__).resolve().parent
sys.path.insert(0, str(ICI.parent / "STRAT-20261031-03"))
AGE_MIN, AGE_MAX, LIQ_MIN, FEN_LIQ, NOMS_MAX = 7, 60, 20e6, 30, 6
AVANT, APRES = 90, 60          # recompte du 05/12 : fenêtre de recouvrement élargie à [L − 90 j ; L + 60 j] (était ± 30 j)
TYPES_NON_CRYPTO = {"stock", "ETF", "commodity", "forex"}   # champ symbolType des instruments de Bybit
DEBUT, FIN = pd.Timestamp("2021-01-04"), pd.Timestamp("2026-11-30")
STABLES = {"USDC", "USDE", "FDUSD", "DAI", "TUSD", "BUSD", "USDP", "PYUSD", "USD1", "RLUSD", "USDD", "EURC", "EUR", "XUSD", "USTC",
           "BFUSD", "PAXG", "XAUT"}   # stablecoins et actifs indexés (liste de STRAT-03 reprise)
BYBIT = "https://api.bybit.com/v5/market/kline"


def jeton(sym):
    """Nom normalisé du jeton : BTCUSDT → BTC ; 1000PEPEUSDT → PEPE ; SHIB1000USDT → SHIB ; 1000000MOGUSDT → MOG."""
    b = sym[:-4] if sym.endswith("USDT") else sym
    b = re.sub(r"^(10+|1M)(?=[A-Z])", "", b)
    b = re.sub(r"(?<=[A-Z])10+$", "", b)
    return b


def exclu(sym, non_crypto=frozenset()):
    j = jeton(sym)
    return j in STABLES or "DOM" in j or sym in non_crypto


def classe(L, vie_binance):
    """'commune' si un perpétuel Binance du même jeton a coté pendant [L − 90 j, L + 60 j], sinon 'propre'."""
    for a, b in vie_binance:
        if a <= L + pd.Timedelta(days=APRES) and b >= L - pd.Timedelta(days=AVANT):
            return "commune"
    return "propre"


def eligibles(vol: dict, L: dict, d: pd.Timestamp):
    """Noms éligibles le jour d (signal à 00:00 UTC, données jusqu'à la veille). vol[s] : série journalière du volume USDT."""
    out = []
    for s, v in vol.items():
        age = (d - L[s]).days
        if not (AGE_MIN <= age <= AGE_MAX):
            continue
        veille = v.get(d - pd.Timedelta(days=1), 0.0)
        if not (veille > 0):
            continue
        h = v[(v.index >= max(L[s], d - pd.Timedelta(days=FEN_LIQ))) & (v.index < d)]
        med = float(h.median()) if len(h) else 0.0
        if med >= LIQ_MIN:
            out.append((s, med))
    return [s for s, _ in sorted(out, key=lambda x: (-x[1], x[0]))[:NOMS_MAX]]


def compter(vol, L, jours):
    n = pd.Series({d: len(eligibles(vol, L, d)) for d in jours})
    sem = n.groupby(n.index.to_period("W-SUN")).sum()
    return n, {"lignes": int(n.sum()), "jours_avec_nom": int((n > 0).sum()), "semaines_avec_position": int((sem > 0).sum()),
               "semaines": int(len(sem)), "noms_par_jour_moyen": round(float(n.mean()), 3),
               "lignes_par_annee": {str(y): int(g.sum()) for y, g in n.groupby(n.index.year)}}


def bybit_volumes(sym, premier_jour, session):
    """Volumes USDT journaliers des 80 premiers jours (le prix n'est pas conservé)."""
    d0 = pd.Timestamp(premier_jour) - pd.Timedelta(days=2)
    debut, fin = int(d0.timestamp() * 1000), int((d0 + pd.Timedelta(days=82)).timestamp() * 1000)
    for essai in range(5):
        try:
            r = session.get(BYBIT, params={"category": "linear", "symbol": sym, "interval": "D", "start": debut, "end": fin, "limit": 200}, timeout=30).json()
            break
        except Exception:  # noqa: BLE001
            time.sleep(2 + 3 * essai)
    else:
        return None
    lst = (r.get("result") or {}).get("list") or []
    time.sleep(0.12)
    if not lst:
        return None
    return pd.Series({pd.Timestamp(int(x[0]), unit="ms"): float(x[6]) for x in lst}).sort_index()


def non_crypto_bybit(session, vie, liste_binance):
    """Contrats non crypto d'après Bybit : symbolType stock, ETF, commodity ou forex des instruments actifs. Pour les
    symboles absents de l'API (délistés), repli : nom présent dans la liste non crypto de Binance ET premier jour d'archive
    postérieur au premier lancement d'un contrat non crypto chez Bybit (avant, Bybit n'en cotait pas)."""
    inst, cur = [], ""
    while True:
        p = {"category": "linear", "limit": 1000}
        if cur:
            p["cursor"] = cur
        r = session.get("https://api.bybit.com/v5/market/instruments-info", params=p, timeout=30).json()["result"]
        inst += r["list"]
        cur = r.get("nextPageCursor") or ""
        if not cur:
            break
    actifs = {x["symbol"] for x in inst}
    nc = {x["symbol"] for x in inst if x.get("symbolType") in TYPES_NON_CRYPTO}
    lanc = [int(x["launchTime"]) for x in inst if x.get("symbolType") in TYPES_NON_CRYPTO and x.get("launchTime")]
    debut_nc = pd.Timestamp(min(lanc), unit="ms").normalize() if lanc else None
    repli = {s for s, v in vie.items() if s not in actifs and s in liste_binance and debut_nc is not None
             and v.get("premier_jour_archive") and pd.Timestamp(v["premier_jour_archive"]) >= debut_nc}
    return frozenset(nc | repli), {"actifs_non_crypto_bybit": len(nc), "repli_delistes": sorted(repli),
                                   "premier_lancement_non_crypto": str(debut_nc.date()) if debut_nc is not None else None}


def vies_binance(src):
    """Première et dernière journée de volume de chaque perpétuel USDT de Binance (archives mensuelles)."""
    import donnees_binance as db
    out = {}
    for s in db.symboles_usdt(src):
        r = src._get(db.S3, {"prefix": f"{db.RACINE}/klines/{s}/1d/", "delimiter": "/"})
        mois = sorted(set(re.findall(r"-1d-(\d{4}-\d{2})\.zip<", r.text)))
        if not mois:
            continue
        a = src.lire(f"{db.RACINE}/klines/{s}/1d/{s}-1d-{mois[0]}.zip")
        b = src.lire(f"{db.RACINE}/klines/{s}/1d/{s}-1d-{mois[-1]}.zip")
        ka, kb = (db.lire_klines(a) if a else None), (db.lire_klines(b) if b else None)
        if ka is None or kb is None:
            continue
        va, vb = ka[ka["volume_usdt"] > 0], kb[kb["volume_usdt"] > 0]
        if len(va) and len(vb):
            out.setdefault(jeton(s), []).append((pd.Timestamp(va.index.min()), pd.Timestamp(vb.index.max())))
    return out


def main():
    import requests
    import donnees_binance as db
    ap = argparse.ArgumentParser()
    ap.add_argument("--audit", required=True)
    ap.add_argument("--cache", required=True)
    ap.add_argument("--non-crypto", default=str(ICI.parent / "STRAT-20261102-06" / "exclusions_non_coin.json"))
    ap.add_argument("--sorties", default=str(ICI / "resultats"))
    a = ap.parse_args()
    t0 = dt.datetime.now(dt.timezone.utc)
    vie = json.loads(Path(a.audit).read_text())["bybit"]["vie"]
    nc = json.loads(Path(a.non_crypto).read_text()) if Path(a.non_crypto).exists() else {}
    liste_binance = frozenset((nc.get("symboles") if isinstance(nc, dict) else nc) or [])
    sess = requests.Session()
    non_crypto, info_nc = non_crypto_bybit(sess, vie, liste_binance)
    vol, L, exclus, sans = {}, {}, [], []
    for s, v in sorted(vie.items()):
        if not v.get("premier_jour_archive") or pd.Timestamp(v["premier_jour_archive"]) > FIN:
            continue
        if exclu(s, non_crypto):
            exclus.append(s)
            continue
        x = bybit_volumes(s, v["premier_jour_archive"], sess)
        if x is None or not (x > 0).any():
            sans.append(s)
            continue
        vol[s], L[s] = x, x[x > 0].index.min()
    vb = vies_binance(db.VisionHTTP(Path(a.cache)))
    cl = {s: classe(L[s], vb.get(jeton(s), [])) for s in vol}
    jours = pd.date_range(DEBUT, FIN, freq="D")
    res = {"genere_utc": t0.strftime("%Y-%m-%dT%H:%M:%SZ"), "regle": "volumes et dates seulement, aucun prix lu",
           "symboles_archive": len(vie), "exclus_par_nom": len(exclus), "exclus": exclus, "non_crypto": info_nc,
           "fenetre_recouvrement_jours": [-AVANT, APRES], "sans_volume_api": len(sans), "symboles_comptes": len(vol),
           "cotations_par_classe": pd.Series(cl).value_counts().to_dict(),
           "cotations_par_annee_et_classe": {f"{y}_{c}": int(n) for (y, c), n in pd.DataFrame({"a": [L[s].year for s in vol], "c": [cl[s] for s in vol]}).value_counts().items()},
           "jetons_binance": len(vb), "classes": {}}
    series = {}
    for c in ("propre", "commune"):
        sub = {s: vol[s] for s in vol if cl[s] == c}
        n, r = compter(sub, {s: L[s] for s in sub}, jours)
        res["classes"][c] = r
        series[c] = n
    p = res["classes"]["propre"]
    res["exigence_100_lignes_30_semaines_propres"] = bool(p["lignes"] >= 100 and p["semaines_avec_position"] >= 30)
    res["duree_s"] = round((dt.datetime.now(dt.timezone.utc) - t0).total_seconds(), 1)
    out = Path(a.sorties)
    out.mkdir(parents=True, exist_ok=True)
    h = t0.strftime("%Y%m%dT%H%M%SZ")
    (out / f"controle_bybit_{h}.json").write_text(json.dumps(res, indent=1, ensure_ascii=False, default=str))
    pd.DataFrame(series).to_csv(out / f"controle_bybit_noms_par_jour_{h}.csv")
    pd.DataFrame({"symbole": list(vol), "cotation": [str(L[s].date()) for s in vol], "classe": [cl[s] for s in vol]}).to_csv(out / f"controle_bybit_cotations_{h}.csv", index=False)
    print(json.dumps({k: res[k] for k in ("symboles_comptes", "cotations_par_classe", "classes", "exigence_100_lignes_30_semaines_propres", "duree_s")}, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
