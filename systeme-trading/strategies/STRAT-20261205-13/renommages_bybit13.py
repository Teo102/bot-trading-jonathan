#!/usr/bin/env python3
"""Liste des faux nouveaux noms de Bybit pour STRAT-13 (fiche § 3 ; leçon L9), sans aucun prix.

1. Annonces publiques de Bybit (/v5/announcements/index, toutes catégories, toutes pages) : titres qui parlent de
   renommage, de changement de symbole, d'échange de jeton, de migration ou de redénomination. Les symboles cités dans le
   titre sont extraits ; chaque candidat est ensuite rapproché des cotations de l'archive de Bybit.
2. Doublons multiplicateurs : deux symboles de l'archive qui portent le même jeton normalisé (« 1000X » et « X », ou
   « X1000 ») ; le plus récent est un faux nouveau nom.
Sortie : un CSV de candidats avec le titre et la date de l'annonce, à relire nom par nom avant le gel.
Usage : python -I -B renommages_bybit13.py --audit audit.json --cotations controle_bybit_cotations.csv --sorties resultats
"""
import argparse, datetime as dt, json, re, time
from pathlib import Path
import pandas as pd, requests

ICI = Path(__file__).resolve().parent
URL = "https://api.bybit.com/v5/announcements/index"
MOTS = re.compile(r"renam|ticker change|symbol change|token swap|swap of|migration|migrat|rebrand|redenominat|contract swap|"
                  r"will be changed to|name change|changing .* to", re.I)
SYMBOLE = re.compile(r"\b([0-9]*[A-Z][A-Z0-9]{1,15})(?:USDT|USDC|USD)?\b")


def jeton(sym):
    b = sym[:-4] if sym.endswith("USDT") else sym
    b = re.sub(r"^(10+|1M)(?=[A-Z])", "", b)
    return re.sub(r"(?<=[A-Z])10+$", "", b)


def annonces(session, pause=0.15):
    out, page = [], 1
    while True:
        for essai in range(5):
            try:
                r = session.get(URL, params={"locale": "en-US", "limit": 100, "page": page}, timeout=30).json()
                break
            except Exception:  # noqa: BLE001
                time.sleep(2 + 3 * essai)
        else:
            raise RuntimeError(f"annonces injoignables, page {page}")
        lst = (r.get("result") or {}).get("list") or []
        if not lst:
            return out
        out += [{"titre": x.get("title", ""), "date": dt.datetime.fromtimestamp(int(x["dateTimestamp"]) / 1000, dt.timezone.utc).date().isoformat(),
                 "type": (x.get("type") or {}).get("key"), "url": x.get("url")} for x in lst]
        page += 1
        time.sleep(pause)


def candidats_annonces(liste, symboles_bybit):
    """Annonces de renommage ; symboles de l'archive dont le jeton est cité dans le titre."""
    jetons = {}
    for s in symboles_bybit:
        jetons.setdefault(jeton(s), []).append(s)
    rows = []
    for a in liste:
        if not MOTS.search(a["titre"]):
            continue
        cites = {m for m in SYMBOLE.findall(a["titre"].upper())}
        touches = sorted({s for c in cites for s in jetons.get(jeton(c + "USDT") if not c.endswith("USDT") else jeton(c), [])})
        rows.append({**a, "jetons_cites": " ".join(sorted(cites)), "symboles_archive_touches": " ".join(touches)})
    return rows


def doublons_multiplicateurs(cot: pd.DataFrame):
    rows = []
    for j, g in cot.assign(jeton=cot.symbole.map(jeton)).groupby("jeton"):
        if len(g) < 2:
            continue
        g = g.sort_values("cotation")
        for _, x in g.iloc[1:].iterrows():
            rows.append({"symbole": x.symbole, "cotation": str(x.cotation)[:10], "jeton": j, "deja_cote": " ".join(g.iloc[:-1].symbole)})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audit", required=True)
    ap.add_argument("--cotations", required=True)
    ap.add_argument("--sorties", default=str(ICI / "resultats"))
    a = ap.parse_args()
    vie = json.loads(Path(a.audit).read_text())["bybit"]["vie"]
    cot = pd.read_csv(a.cotations)
    A = annonces(requests.Session())
    cands = candidats_annonces(A, list(vie))
    doubles = doublons_multiplicateurs(pd.DataFrame({"symbole": list(vie), "cotation": [v.get("premier_jour_archive") or "9999" for v in vie.values()]}))
    comptes = set(cot.symbole)
    out = Path(a.sorties)
    out.mkdir(parents=True, exist_ok=True)
    h = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    pd.DataFrame(cands).to_csv(out / f"renommages_annonces_{h}.csv", index=False)
    pd.DataFrame(doubles).to_csv(out / f"doublons_multiplicateurs_{h}.csv", index=False)
    touches = sorted({s for r in cands for s in r["symboles_archive_touches"].split() if s} & comptes)
    R = {"genere_utc": h, "annonces_lues": len(A), "plus_ancienne": min(x["date"] for x in A), "plus_recente": max(x["date"] for x in A),
         "annonces_de_renommage": len(cands), "symboles_comptes_touches_par_une_annonce": touches,
         "doublons_multiplicateurs": [d["symbole"] for d in doubles], "doublons_dans_le_compte": sorted({d["symbole"] for d in doubles} & comptes)}
    (out / f"renommages_{h}.json").write_text(json.dumps(R, indent=1, ensure_ascii=False))
    print(json.dumps({k: (v if not isinstance(v, list) else len(v)) for k, v in R.items()}, ensure_ascii=False))


if __name__ == "__main__":
    main()
