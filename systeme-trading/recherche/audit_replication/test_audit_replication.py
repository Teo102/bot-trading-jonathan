"""Tests synthétiques de l'audit de réplication. Aucun réseau. Un prix sentinelle ne doit jamais apparaître en sortie."""
import json, random, shutil, tempfile
from pathlib import Path
import audit_replication as A

SENT = "98765.4321"           # prix sentinelle injecté dans toutes les bougies et tous les taux
J0 = A.ms(A.dt.datetime(2024, 3, 1))


def bougies(debut, n, pas=A.H):
    return [[str(debut + i * pas), SENT, SENT, SENT, SENT, "1", "1"] for i in range(n)]


class Faux:
    def __init__(self):
        self.n, self.erreurs, self.appels = 0, 0, []

    def texte(self, url):
        self.appels.append(url)
        if url == A.BYBIT_ARCHIVE:
            return '<a href="AAAUSDT/">AAAUSDT/</a><a href="BBBUSDT/">x</a><a href="CCCUSDT/">x</a><a href="BTCUSD/">x</a>'
        if url == "https://public.bybit.com/":
            return '<a href="trading/">t</a><a href="premium_index/">p</a>'
        for s in ("AAAUSDT", "BBBUSDT", "CCCUSDT"):
            if url.endswith(s + "/"):
                return f'<a href="{s}2024-03-01.csv.gz">a</a><a href="{s}2024-06-30.csv.gz">b</a>'
        return ""

    def get(self, base, chemin, p):
        self.appels.append((chemin, dict(p)))
        if chemin == "/v5/market/instruments-info":
            return {"result": {"list": [{"symbol": s, "quoteCoin": "USDT", "contractType": "LinearPerpetual", "status": "Trading",
                                         "launchTime": str(J0)} for s in ("AAAUSDT", "BBBUSDT")], "nextPageCursor": ""}}
        if chemin in ("/v5/market/kline", "/v5/market/mark-price-kline"):
            if p["symbol"] == "CCCUSDT":
                return {"result": {"list": []}}                     # délisté : l'API ne rend plus rien
            fin = p["end"]
            return {"result": {"list": list(reversed(bougies(max(p["start"], fin - 999 * A.H), min(1000, (fin - p["start"]) // A.H + 1))))}}
        if chemin == "/v5/market/funding/history":
            return {"result": {"list": [{"fundingRateTimestamp": str(p["startTime"] + i * 8 * A.H), "fundingRate": SENT} for i in range(120)]}}
        if chemin == "/api/v5/public/instruments":
            return {"data": [{"instId": "AAA-USDT-SWAP", "settleCcy": "USDT", "state": "live", "listTime": str(J0)}]}
        if chemin in ("/api/v5/market/history-candles", "/api/v5/market/history-mark-price-candles"):
            if p["instId"] != "AAA-USDT-SWAP":
                return {"code": "51001", "msg": "Instrument ID does not exist", "data": []}
            apres = p.get("after", 0)
            lst = [x for x in bougies(J0, 24 * 90) if int(x[0]) < apres][-100:]
            return {"code": "0", "data": list(reversed(lst))}
        if chemin == "/api/v5/public/funding-rate-history":
            apres = p.get("after", J0 + 300 * A.JOUR)
            debut = J0 + 210 * A.JOUR
            lst = [t for t in range(debut, apres, 8 * A.H)][-100:]
            return {"data": [{"fundingTime": str(t), "fundingRate": SENT} for t in reversed(lst)]}
        raise AssertionError(chemin)

    def post(self, url, corps):
        self.appels.append(corps)
        if corps["type"] == "meta":
            return {"universe": [{"name": "OLD", "isDelisted": True}, {"name": "NEW"}]}
        if corps["type"] == "fundingHistory":
            debut = J0 + max(0, -(-(corps["startTime"] - J0) // A.H)) * A.H      # heures pleines, comme l'API
            fin = corps.get("endTime", J0 + 400 * A.JOUR)
            return [{"time": t, "fundingRate": SENT, "premium": SENT} for t in range(debut, fin, A.H)][:500]
        if corps["type"] == "candleSnapshot":
            return [] if corps["req"]["coin"] == "OLD" else [{"t": J0 + i * A.H, "o": SENT, "c": SENT} for i in range(24 * 90)]
        raise AssertionError(corps)


def test_analyse_des_index():
    assert A.analyser_dossier('<a href="X1USDT/">x</a><a href="../">..</a><a href="f.csv.gz">f</a>') == ["X1USDT"]
    assert A.analyser_fichiers('<a href="XUSDT2021-01-02.csv.gz"></a><a href="XUSDT2020-05-01.csv.gz"></a>', "XUSDT") == ("2020-05-01", "2021-01-02", 2)
    assert A.analyser_fichiers("", "XUSDT") == (None, None, 0)


def test_compter_fenetre_et_trou():
    r = A.compter([J0, J0 + A.H, J0 + 5 * A.H, J0 + 999 * A.JOUR], J0, J0 + A.JOUR)
    assert r["n"] == 3 and r["plus_grand_trou_h"] == 4.0 and r["premier"].startswith("2024-03-01")


def test_bybit_delistes_et_sans_prix():
    f = Faux()
    r = A.auditer_bybit(f, random.Random(A.GRAINE), 5, 5)
    assert r["delistes"] == 1 and r["liste_delistes"] == ["CCCUSDT"] and r["symboles_archive_usdt"] == 3
    c = r["sondes"]["CCCUSDT"]
    assert c["delisté"] and c["bougies_1h"]["n"] == 0 and c["archive_premium_index"]["jours"] == 2
    a = r["sondes"]["AAAUSDT"]
    assert a["bougies_1h"]["n"] == 24 * 90 + 1 and a["marque_1h"]["n"] == 24 * 90 + 1 and a["financement"]["n"] == 120
    assert SENT not in json.dumps(r)


def test_okx_retires_et_profondeur():
    f = Faux()
    r = A.auditer_okx(f, random.Random(1), 3, ["AAAUSDT", "ZZZUSDT"])
    s = r["sondes"]["AAA-USDT-SWAP"]
    assert s["bougies_1h"]["n"] == 24 * 90 and s["financement_profondeur_api"]["plus_ancien"].startswith("2024-09-27")
    assert r["noms_retires_testes"] == {"ZZZ-USDT-SWAP": {"code": "51001", "n": 0}}
    assert SENT not in json.dumps(r)


def test_hyperliquid_delistes_sans_marque():
    f = Faux()
    r = A.auditer_hyperliquid(f, random.Random(1), 1, 1)
    assert r["delistes"] == 1 and r["sondes"]["OLD"]["delisté"]
    assert r["sondes"]["OLD"]["bougies_1h"]["n"] == 0 and r["sondes"]["OLD"]["financement"]["n"] == 24 * 90
    assert r["sondes"]["NEW"]["marque_1h"]["n"] == 0
    assert SENT not in json.dumps(r)


def test_synthese_et_disque():
    s = {"X": {"delisté": True, "bougies_1h": {"n": 2000}}, "Y": {"delisté": True, "bougies_1h": {"n": 10}}, "Z": {"delisté": False, "bougies_1h": {"n": 2000}}}
    assert A.taux_couverture(s, "bougies_1h", True, 1440) == "1/2" and A.taux_couverture(s, "bougies_1h", False, 1440) == "1/1"
    assert A.disque_estime(1000)["mo"] < 400


def test_refus_sous_300_mo(monkeypatch=None):
    vrai = shutil.disk_usage
    shutil.disk_usage = lambda p: type("U", (), {"free": 100 * 1024 * 1024})()
    try:
        assert A.main(["--sorties", tempfile.mkdtemp()]) == 2
    finally:
        shutil.disk_usage = vrai


if __name__ == "__main__":
    import traceback
    noms = [n for n in sorted(globals()) if n.startswith("test_")]
    ech = 0
    for n in noms:
        try:
            globals()[n]()
        except Exception:
            ech += 1
            print("ÉCHEC", n)
            traceback.print_exc()
    print(f"{len(noms) - ech}/{len(noms)} tests verts")
    raise SystemExit(1 if ech else 0)
