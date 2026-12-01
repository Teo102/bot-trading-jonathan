#!/usr/bin/env python3
"""Audit des données pour la réplication de STRAT-06 sur Bybit, OKX et Hyperliquid (étape 1, décidée le 01/12/2026).

AUCUN RENDEMENT, AUCUN PRIX ÉCRIT. Le script ne garde que des comptes et des horodatages : nombre de contrats, dates de
cotation et de dernière trace, nombre de bougies, de bougies de prix de marque et de taux de financement disponibles
dans les 90 premiers jours de vie d'un contrat (la fenêtre utile de STRAT-06 : âge de 7 à 60 jours). Les valeurs des
bougies et des taux sont lues en mémoire pour être comptées, puis jetées ; aucune n'est écrite ni affichée.

Questions auditées, par plateforme :
  1. univers des perpétuels USDT, **contrats délistés compris** (biais du survivant) et date de cotation ;
  2. bougies 1 h, prix de marque 1 h et financement disponibles dans les 90 premiers jours, sur un échantillon tiré
     au hasard (graine écrite avant : 20261201) de contrats délistés et de contrats actifs ;
  3. profondeur des historiques (limites connues des API, vérifiées et non supposées) ;
  4. volume disque d'un téléchargement complet, estimé sans rien télécharger.

Sources :
  Bybit       API v5 (instruments, kline, mark-price-kline, funding/history) et archive publique public.bybit.com/trading
              (un dossier par symbole, délistés compris : sert à lister les délistés et à dater leur vie).
  OKX         API v5 (instruments SWAP, history-candles, history-mark-price-candles, funding-rate-history). L'API ne
              liste pas les contrats retirés : on teste les noms délistés de Bybit chez OKX.
  Hyperliquid API info (meta avec drapeau isDelisted, fundingHistory, candleSnapshot). Pas d'historique public du prix de
              marque par l'API : le constat est écrit, l'archive S3 « requester pays » n'est pas lue (payante).

Disque : rien n'est téléchargé en masse ; les sorties font moins de 1 Mo. Refus de démarrer sous 300 Mo libres.
Usage (serveur) : python3 -I -B audit_replication.py --sorties DIR [--n-delistes 30] [--n-actifs 10] [--pause 0.15]
"""
from __future__ import annotations

import argparse, datetime as dt, json, random, re, shutil, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

GRAINE = 20261201
FENETRE_JOURS = 90
H = 3_600_000
JOUR = 86_400_000
DISQUE_MIN = 300 * 1024 * 1024
OCTETS_BOUGIE = 60          # ligne CSV d'une bougie 1 h, ordre de grandeur pour l'estimation du disque
OCTETS_TAUX = 40
BYBIT, BYBIT_ARCHIVE = "https://api.bybit.com", "https://public.bybit.com/trading/"
OKX, HL = "https://www.okx.com", "https://api.hyperliquid.xyz/info"


def ms(d: dt.datetime) -> int:
    return int(d.replace(tzinfo=dt.timezone.utc).timestamp() * 1000)


def iso(t: int | None) -> str | None:
    return None if t is None else dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")


class Http:
    """Appels publics, sans clé. Remplacée par un faux dans les tests."""

    def __init__(self, pause: float = 0.15):
        self.pause, self.n, self.erreurs = pause, 0, 0

    def _brut(self, url, data=None):
        for essai in range(4):
            try:
                self.n += 1
                req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json", "User-Agent": "audit-replication"})
                with urllib.request.urlopen(req, timeout=40) as r:
                    texte = r.read().decode()
                time.sleep(self.pause)
                return texte
            except urllib.error.HTTPError as e:
                self.erreurs += 1
                if e.code in (400, 404):
                    return None
            except Exception:  # noqa: BLE001
                self.erreurs += 1
            time.sleep(2 + 3 * essai)
        return None

    def texte(self, url):
        return self._brut(url)

    def get(self, base, chemin, params):
        t = self._brut(base + chemin + "?" + urllib.parse.urlencode(params))
        return None if t is None else json.loads(t)

    def post(self, url, corps):
        t = self._brut(url, json.dumps(corps).encode())
        return None if t is None else json.loads(t)


# ---------------------------------------------------------------- comptage sans valeur

def compter(horodatages, debut, fin) -> dict:
    """Ne garde que le nombre de points dans [debut, fin], le premier et le dernier, et le plus grand trou (heures)."""
    ts = sorted({int(t) for t in horodatages if debut <= int(t) <= fin})
    trou = max((b - a for a, b in zip(ts, ts[1:])), default=0) / H
    return {"n": len(ts), "premier": iso(ts[0]) if ts else None, "dernier": iso(ts[-1]) if ts else None, "plus_grand_trou_h": round(trou, 1)}


def fenetre(debut_ms: int) -> tuple[int, int]:
    return debut_ms, debut_ms + FENETRE_JOURS * JOUR


# ---------------------------------------------------------------- Bybit

def analyser_dossier(html: str) -> list[str]:
    """Noms des sous-dossiers d'une page d'index (« BTCUSDT/ »)."""
    return sorted({m for m in re.findall(r'href="([A-Za-z0-9_]+)/"', html)})


def analyser_fichiers(html: str, sym: str) -> tuple[str | None, str | None, int]:
    """Première et dernière date des fichiers « SYM2021-03-25.csv.gz » d'un dossier, et leur nombre."""
    d = sorted(set(re.findall(re.escape(sym) + r"(\d{4}-\d{2}-\d{2})\.csv\.gz", html)))
    return (d[0], d[-1], len(d)) if d else (None, None, 0)


def bybit_instruments(http) -> dict:
    out, curseur = {}, ""
    while True:
        p = {"category": "linear", "limit": 1000}
        if curseur:
            p["cursor"] = curseur
        r = http.get(BYBIT, "/v5/market/instruments-info", p) or {}
        res = r.get("result") or {}
        for x in res.get("list") or []:
            if x.get("quoteCoin") == "USDT" and x.get("contractType") == "LinearPerpetual":
                out[x["symbol"]] = {"statut": x.get("status"), "cotation": iso(int(x["launchTime"])) if x.get("launchTime") else None}
        curseur = res.get("nextPageCursor") or ""
        if not curseur:
            return out


def bybit_series(http, sym, debut, fin) -> dict:
    """Bougies 1 h, prix de marque 1 h et financement dans la fenêtre : comptes seulement."""
    def kl(chemin):
        ts, fin_p = [], fin
        for _ in range(4):
            r = http.get(BYBIT, chemin, {"category": "linear", "symbol": sym, "interval": "60", "start": debut, "end": fin_p, "limit": 1000}) or {}
            lst = (r.get("result") or {}).get("list") or []
            if not lst:
                break
            ts += [int(x[0]) for x in lst]
            fin_p = min(int(x[0]) for x in lst) - H
            if len(lst) < 1000 or fin_p < debut:
                break
        return compter(ts, debut, fin)
    ts, fin_p = [], fin
    for _ in range(6):
        r = http.get(BYBIT, "/v5/market/funding/history", {"category": "linear", "symbol": sym, "startTime": debut, "endTime": fin_p, "limit": 200}) or {}
        lst = (r.get("result") or {}).get("list") or []
        if not lst:
            break
        ts += [int(x["fundingRateTimestamp"]) for x in lst]
        fin_p = min(int(x["fundingRateTimestamp"]) for x in lst) - 1
        if len(lst) < 200:
            break
    return {"bougies_1h": kl("/v5/market/kline"), "marque_1h": kl("/v5/market/mark-price-kline"), "financement": compter(ts, debut, fin)}


def auditer_bybit(http, rng, n_del, n_act, limite_archive=None) -> dict:
    inst = bybit_instruments(http)
    actifs = {s for s, v in inst.items() if v["statut"] == "Trading"}
    archive = [s for s in analyser_dossier(http.texte(BYBIT_ARCHIVE) or "") if s.endswith("USDT")]
    vie = {}
    for s in archive[:limite_archive]:
        a, b, n = analyser_fichiers(http.texte(BYBIT_ARCHIVE + s + "/") or "", s)
        vie[s] = {"premier_jour_archive": a, "dernier_jour_archive": b, "jours": n}
    delistes = sorted(s for s in vie if s not in actifs and vie[s]["premier_jour_archive"])
    ech_del = rng.sample(delistes, min(n_del, len(delistes)))
    ech_act = rng.sample(sorted(actifs & set(vie)), min(n_act, len(actifs & set(vie))))
    racines = analyser_dossier(http.texte(BYBIT_ARCHIVE.replace("trading/", "")) or "")
    sondes = {}
    for s in ech_del + ech_act:
        d0 = ms(dt.datetime.fromisoformat(vie[s]["premier_jour_archive"]))
        sondes[s] = {"delisté": s in ech_del, "debut_fenetre": iso(d0), **bybit_series(http, s, *fenetre(d0))}
        # repli pour les délistés si l'API ne rend plus rien : dossiers d'archive de l'indice de prime et de l'indice
        for r in ("premium_index", "spot_index"):
            if r in racines:
                x, y, n = analyser_fichiers(http.texte(BYBIT_ARCHIVE.replace("trading/", r + "/") + s + "/") or "", s)
                sondes[s]["archive_" + r] = {"premier": x, "dernier": y, "jours": n}
    return {"instruments_api": len(inst), "actifs_api": len(actifs), "symboles_archive_usdt": len(archive), "racines_archive": racines,
            "delistes": len(delistes), "liste_delistes": delistes, "vie": vie, "sondes": sondes}


# ---------------------------------------------------------------- OKX

def okx_instruments(http) -> dict:
    r = http.get(OKX, "/api/v5/public/instruments", {"instType": "SWAP"}) or {}
    return {x["instId"]: {"etat": x.get("state"), "cotation": iso(int(x["listTime"])) if x.get("listTime") else None}
            for x in r.get("data") or [] if x.get("settleCcy") == "USDT"}


def okx_bougies(http, chemin, inst, debut, fin) -> dict:
    ts, apres = [], fin + 1
    for _ in range(25):
        r = http.get(OKX, chemin, {"instId": inst, "bar": "1H", "after": apres, "limit": 100}) or {}
        if r.get("code") not in ("0", 0):
            return {"n": 0, "erreur": r.get("code"), "message": str(r.get("msg"))[:80]}
        lst = r.get("data") or []
        if not lst:
            break
        ts += [int(x[0]) for x in lst]
        apres = min(int(x[0]) for x in lst)
        if apres <= debut:
            break
    return compter(ts, debut, fin)


def okx_financement_profondeur(http, inst) -> dict:
    """Page vers le passé jusqu'au bout : plus ancien taux accessible par l'API (limite connue : environ 3 mois)."""
    ts, apres = [], None
    for _ in range(40):
        p = {"instId": inst, "limit": 100}
        if apres:
            p["after"] = apres
        r = http.get(OKX, "/api/v5/public/funding-rate-history", p) or {}
        lst = r.get("data") or []
        if not lst:
            break
        ts += [int(x["fundingTime"]) for x in lst]
        apres = min(int(x["fundingTime"]) for x in lst)
    return {"n": len(ts), "plus_ancien": iso(min(ts)) if ts else None}


def auditer_okx(http, rng, n_act, noms_delistes) -> dict:
    inst = okx_instruments(http)
    actifs = sorted(i for i, v in inst.items() if v["etat"] == "live")
    sondes = {}
    for i in rng.sample(actifs, min(n_act, len(actifs))):
        d0 = ms(dt.datetime.strptime(inst[i]["cotation"], "%Y-%m-%dT%H:%MZ")) if inst[i]["cotation"] else None
        if d0 is None:
            continue
        a, b = fenetre(d0)
        sondes[i] = {"delisté": False, "debut_fenetre": iso(d0), "bougies_1h": okx_bougies(http, "/api/v5/market/history-candles", i, a, b),
                     "marque_1h": okx_bougies(http, "/api/v5/market/history-mark-price-candles", i, a, b),
                     "financement_profondeur_api": okx_financement_profondeur(http, i)}
    # contrats retirés : l'API ne les liste pas ; on demande les noms délistés chez Bybit et absents d'OKX aujourd'hui
    tests = {}
    for s in noms_delistes:
        i = s[:-4] + "-USDT-SWAP"
        if i in inst:
            continue
        r = http.get(OKX, "/api/v5/market/history-candles", {"instId": i, "bar": "1D", "limit": 5}) or {}
        tests[i] = {"code": r.get("code"), "n": len(r.get("data") or [])}
    return {"instruments_api_usdt": len(inst), "actifs": len(actifs), "sondes": sondes, "noms_retires_testes": tests}


# ---------------------------------------------------------------- Hyperliquid

def auditer_hyperliquid(http, rng, n_del, n_act) -> dict:
    meta = http.post(HL, {"type": "meta"}) or {}
    uni = meta.get("universe") or []
    delistes = sorted(x["name"] for x in uni if x.get("isDelisted"))
    actifs = sorted(x["name"] for x in uni if not x.get("isDelisted"))
    sondes = {}
    for c in rng.sample(delistes, min(n_del, len(delistes))) + rng.sample(actifs, min(n_act, len(actifs))):
        f = http.post(HL, {"type": "fundingHistory", "coin": c, "startTime": 0}) or []
        if not f:
            sondes[c] = {"delisté": c in delistes, "financement": {"n": 0}}
            continue
        d0 = min(int(x["time"]) for x in f)
        a, b = fenetre(d0)
        ts, t = [], a
        for _ in range(8):
            g = http.post(HL, {"type": "fundingHistory", "coin": c, "startTime": t, "endTime": b}) or []
            if not g:
                break
            ts += [int(x["time"]) for x in g]
            t = max(int(x["time"]) for x in g) + 1
            if len(g) < 500:
                break
        k = http.post(HL, {"type": "candleSnapshot", "req": {"coin": c, "interval": "1h", "startTime": a, "endTime": b}}) or []
        sondes[c] = {"delisté": c in delistes, "debut_fenetre": iso(d0), "premier_financement": iso(d0),
                     "financement": compter(ts, a, b), "bougies_1h": compter([x["t"] for x in k], a, b),
                     "marque_1h": {"n": 0, "note": "aucun historique de prix de marque par l'API publique"}}
    return {"univers": len(uni), "delistes": len(delistes), "actifs": len(actifs), "liste_delistes": delistes, "sondes": sondes}


# ---------------------------------------------------------------- synthèse

def taux_couverture(sondes: dict, cle: str, delisté: bool, mini: int) -> str:
    s = [v for v in sondes.values() if v.get("delisté") == delisté]
    ok = sum(1 for v in s if (v.get(cle) or {}).get("n", 0) >= mini)
    return f"{ok}/{len(s)}"


def disque_estime(n_symboles: int) -> dict:
    """Téléchargement complet de la fenêtre utile (90 jours) : bougies, marque et financement par symbole."""
    b = n_symboles * FENETRE_JOURS * 24 * OCTETS_BOUGIE * 2 + n_symboles * FENETRE_JOURS * 24 * OCTETS_TAUX
    return {"symboles": n_symboles, "mo": round(b / 1e6, 1)}


def synthese(R: dict) -> dict:
    s = {}
    mini = {"bougies_1h": 24 * 60, "marque_1h": 24 * 60, "financement": 60 * 3}   # au moins 60 jours couverts
    for p in ("bybit", "okx", "hyperliquid"):
        if p not in R:
            continue
        sd = R[p].get("sondes", {})
        s[p] = {c: {"delistes": taux_couverture(sd, c, True, m), "actifs": taux_couverture(sd, c, False, m)} for c, m in mini.items()}
    return s


def main(argv=None) -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--sorties", required=True)
    a.add_argument("--n-delistes", type=int, default=30)
    a.add_argument("--n-actifs", type=int, default=10)
    a.add_argument("--pause", type=float, default=0.15)
    a.add_argument("--plateformes", default="bybit,okx,hyperliquid")
    o = a.parse_args(argv)
    out = Path(o.sorties).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    libre = shutil.disk_usage(out).free
    if libre < DISQUE_MIN:
        print(f"refus : {libre / 1e6:.0f} Mo libres, minimum {DISQUE_MIN / 1e6:.0f}")
        return 2
    http, rng = Http(o.pause), random.Random(GRAINE)
    R = {"lu_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "graine": GRAINE, "fenetre_jours": FENETRE_JOURS,
         "disque_libre_mo": round(libre / 1e6)}
    P = o.plateformes.split(",")
    if "bybit" in P:
        R["bybit"] = auditer_bybit(http, rng, o.n_delistes, o.n_actifs)
    if "okx" in P:
        R["okx"] = auditer_okx(http, rng, o.n_actifs, (R.get("bybit") or {}).get("liste_delistes", [])[:40])
    if "hyperliquid" in P:
        R["hyperliquid"] = auditer_hyperliquid(http, rng, o.n_delistes, o.n_actifs)
    R["synthese"] = synthese(R)
    R["disque_estime"] = {p: disque_estime(R[p].get("symboles_archive_usdt") or R[p].get("univers") or R[p].get("instruments_api_usdt") or 0) for p in P if p in R}
    R["appels"], R["erreurs"] = http.n, http.erreurs
    h = R["lu_utc"].replace("-", "").replace(":", "")
    (out / f"audit_replication_{h}.json").write_text(json.dumps(R, indent=1, ensure_ascii=False))
    (out / f"audit_replication_{h}.md").write_text(rapport(R))
    print(json.dumps({"synthese": R["synthese"], "disque_estime": R["disque_estime"], "appels": http.n, "erreurs": http.erreurs}, ensure_ascii=False))
    return 0


def rapport(R: dict) -> str:
    L = [f"# Audit des données de réplication de STRAT-06 ({R['lu_utc']})", "",
         "Aucun prix ni rendement écrit : comptes et horodatages seulement. Graine de l'échantillon : " + str(R["graine"]) + ".", ""]
    if "bybit" in R:
        b = R["bybit"]
        L += ["## Bybit", f"- Perpétuels USDT par l'API : {b['instruments_api']} (dont {b['actifs_api']} actifs) ; symboles USDT de l'archive publique : {b['symboles_archive_usdt']} ; **délistés : {b['delistes']}**.", ""]
    if "okx" in R:
        k = R["okx"]
        n_ok = sum(1 for v in k["noms_retires_testes"].values() if v["n"] > 0)
        L += ["## OKX", f"- Perpétuels USDT par l'API : {k['instruments_api_usdt']} ({k['actifs']} actifs). L'API ne liste pas les retirés : {n_ok} noms retirés sur {len(k['noms_retires_testes'])} testés rendent encore des bougies.", ""]
    if "hyperliquid" in R:
        h = R["hyperliquid"]
        L += ["## Hyperliquid", f"- Univers : {h['univers']} (dont **{h['delistes']} délistés**, drapeau isDelisted). Prix de marque historique : absent de l'API publique.", ""]
    L += ["## Couverture des 90 premiers jours (au moins 60 jours de données)", "", "| Plateforme | Série | Délistés | Actifs |", "|---|---|---|---|"]
    for p, v in R["synthese"].items():
        for c, x in v.items():
            L.append(f"| {p} | {c} | {x['delistes']} | {x['actifs']} |")
    L += ["", "## Disque d'un téléchargement complet de la fenêtre utile", ""]
    L += [f"- {p} : {x['symboles']} symboles, environ {x['mo']} Mo" for p, x in R["disque_estime"].items()]
    L += ["", f"Appels : {R['appels']}, erreurs : {R['erreurs']}. Résultat de recherche, aucun ordre."]
    return "\n".join(L) + "\n"


if __name__ == "__main__":
    sys.exit(main())
