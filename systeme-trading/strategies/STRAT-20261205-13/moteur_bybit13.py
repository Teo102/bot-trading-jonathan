#!/usr/bin/env python3
"""Moteur du verdict unique de STRAT-20261205-13 (STRAT-06-ter sur Bybit), d'après `config_strat13.json` (figée).

Reprend la mécanique de STRAT-06 (moteur_xsmom.jouer_ligne et backtest : entrée à l'ouverture de 01:00 UTC, sortie une
semaine plus tard, stop de 30 % sur le prix de marque, délistage en cours de semaine, financement, coût de rotation sur
l'écart entre la tenue et la cible) et le calendrier de STRAT-06-bis (7 cohortes, une par jour, ligne de 1/84 à brut
100 %, couverture longue BTCUSDT pour la somme des shorts). Série stressée : stop rempli à mi-chemin entre le remplissage
de base et le plus haut de marque de l'heure (mode 1). Sélection : controle_bybit13.eligibles, sur les volumes
journaliers de l'API de Bybit, cotations propres (verdict) et communes (descriptif), faux nouveaux noms exclus.

Agrégation : la semaine-cohorte qui commence le jour d est rangée dans la semaine civile (lundi à dimanche) de d ; la
série hebdomadaire est la somme des cohortes de la semaine.
Usage (serveur) : python -B moteur_bybit13.py --donnees /root/strat13_data --sorties resultats
"""
import argparse, datetime as dt, gzip, hashlib, json, math
from pathlib import Path
import numpy as np, pandas as pd, requests
import controle_bybit13 as c

ICI = Path(__file__).resolve().parent
H = pd.Timedelta(hours=1)
NOTIONNEL = 1 / 84
BTC = "BTCUSDT"


class Couts:
    def __init__(self, cfg, facteur=1.0, stress=False):
        k = cfg["couts"]
        self.frais = k["frais_preneur_par_cote"] * facteur
        self.glissement = k["glissement_par_cote"] * facteur
        self.glissement_stop = 0.003 * facteur
        self.stop = cfg["stop"]["niveau"]
        self.stress = stress


def verifier_gel(cfg_path):
    cfg = json.loads(Path(cfg_path).read_text())
    assert cfg["statut"] == "figee", "configuration non figée"
    for f, h in cfg["references_sha256"].items():
        p = ICI / f if (ICI / f).exists() else ICI / "resultats" / f
        if p.exists():
            assert hashlib.sha256(p.read_bytes()).hexdigest() == h, f"empreinte modifiée depuis le gel : {f}"
    return cfg


# ---------------------------------------------------------------- une ligne (reprise de moteur_xsmom.jouer_ligne)

def jouer_ligne(hs: dict, fin: dict, s: str, sens: int, t_in, t_out, notionnel: float, k: Couts) -> dict:
    d = hs.get(s)
    if d is None or t_in not in d.index or not np.isfinite(d.at[t_in, "open"]):
        return {"symbole": s, "sens": sens, "statut": "absent"}
    o = d["open"]
    px_in = float(o.at[t_in])
    fen = d.index[(d.index >= t_in) & (d.index < t_out)]
    niveau = px_in * (1 - sens * k.stop)
    sortie, t_sortie, statut = None, t_out, "semaine"
    derniere = o.last_valid_index()
    for h in fen:
        oh = o.get(h, np.nan)
        if not np.isfinite(oh):
            continue
        touche = (d.at[h, "marque_bas"] <= niveau) if sens > 0 else (d.at[h, "marque_haut"] >= niveau)
        if touche:
            base = min(niveau, oh) if sens > 0 else max(niveau, oh)
            if k.stress:
                ext = d.at[h, "marque_bas"] if sens > 0 else d.at[h, "marque_haut"]
                base = 0.5 * (base + (min(base, ext) if sens > 0 else max(base, ext)))
            sortie, t_sortie, statut = base * (1 - sens * k.glissement_stop), h, "stop"
            break
    if sortie is None:
        if t_out in d.index and np.isfinite(o.get(t_out, np.nan)):
            sortie = float(o.at[t_out])
        elif derniere is not None and t_out < derniere:                   # trou à l'heure de sortie : ouverture suivante
            suite = o.loc[t_out:].dropna()
            sortie, t_sortie = float(suite.iloc[0]), suite.index[0]
        else:                                                              # plus de bougie : délistage, dernière clôture
            prec = d["clot"].loc[:t_out].last_valid_index()
            sortie, t_sortie, statut = float(d.at[prec, "clot"]), (prec + H if prec is not None else t_out), "delistage"
    rend = sens * (sortie / px_in - 1)
    f = fin.get(s)
    fi = float(-sens * f[(f.index > t_in) & (f.index <= t_sortie)].sum() * notionnel) if f is not None and len(f) else 0.0
    force = 0.0
    if statut == "stop":
        force = notionnel * (1 + rend) * k.frais
    elif statut == "delistage":
        force = notionnel * (1 + rend) * (k.frais + k.glissement)
    return {"symbole": s, "sens": sens, "statut": statut, "pnl_prix": notionnel * rend, "financement": fi,
            "cout_sortie_force": force, "valeur_fin": notionnel * (1 + rend) * sens, "t_sortie": t_sortie}


def cout_de_rotation(tenues, cible, k):
    return sum(abs(cible.get(s, 0.0) - tenues.get(s, 0.0)) for s in set(tenues) | set(cible)) * (k.frais + k.glissement)


# ---------------------------------------------------------------- une cohorte

def jouer_cohorte(jours_decision, selection: dict, hs, fin, k: Couts):
    """selection[d] = liste des shorts décidés à 00:00 UTC le jour d. Couverture : long BTC pour la somme des shorts."""
    tenues, sem, lignes = {}, [], []
    for d in jours_decision:
        t_in, t_out = d + H, d + pd.Timedelta(days=7) + H
        shorts = selection.get(d, [])
        cible = {s: -NOTIONNEL for s in shorts}
        if shorts:
            cible[BTC] = NOTIONNEL * len(shorts)
        cout = cout_de_rotation(tenues, cible, k)
        tenues = {}
        tot = {"pnl": 0.0, "fin": 0.0, "cout": cout}
        for s, n in cible.items():
            r = jouer_ligne(hs, fin, s, 1 if n > 0 else -1, t_in, t_out, abs(n), k)
            r["jour"] = d
            lignes.append(r)
            if r["statut"] == "absent":
                continue
            tot["pnl"] += r["pnl_prix"]
            tot["fin"] += r["financement"]
            tot["cout"] += r["cout_sortie_force"]
            if r["statut"] == "semaine":
                tenues[s] = r["valeur_fin"]
        sem.append({"jour": d, "shorts": len(shorts), **tot, "net": tot["pnl"] + tot["fin"] - tot["cout"]})
    if sem and tenues:
        solde = sum(abs(v) for v in tenues.values()) * (k.frais + k.glissement)
        sem[-1]["cout"] += solde
        sem[-1]["net"] -= solde
    return pd.DataFrame(sem), pd.DataFrame(lignes)


def jouer_sept_cohortes(selection, hs, fin, k, debut, fin_jour):
    jours = pd.date_range(debut, fin_jour, freq="D")
    S, L = [], []
    for co in range(7):
        jd = [d for d in jours if (d - jours[0]).days % 7 == co]
        s, l = jouer_cohorte(jd, selection, hs, fin, k)
        s["cohorte"] = co
        S.append(s)
        L.append(l)
    s, l = pd.concat(S, ignore_index=True), pd.concat(L, ignore_index=True)
    s["semaine"] = s["jour"].dt.to_period("W-SUN")
    return s, l


# ---------------------------------------------------------------- verdict

def bootstrap_moyenne(x, bloc=4, tirages=10000, graine=20261205, niveau=0.90):
    rng = np.random.default_rng(graine)
    x = np.asarray(x, float)
    n = len(x)
    nb = math.ceil(n / bloc)
    m = np.empty(tirages)
    for i in range(tirages):
        dep = rng.integers(0, n - bloc + 1, nb)
        m[i] = np.concatenate([x[j:j + bloc] for j in dep])[:n].mean()
    a = (1 - niveau) / 2
    return float(np.quantile(m, a)), float(np.quantile(m, 1 - a))


def btc_hebdo(hs, semaines):
    o = hs[BTC]["open"]
    out = {}
    for w in semaines:
        a, b = w.start_time + H, w.end_time.normalize() + pd.Timedelta(days=1) + H
        out[w] = float(o.get(b, np.nan) / o.get(a, np.nan) - 1)
    return pd.Series(out)


def statistiques(sem, lignes, hs, cfg, sem2):
    v = cfg["verdict"]
    w = sem.groupby("semaine")["net"].sum().sort_index()
    w2 = sem2.groupby("semaine")["net"].sum().reindex(w.index).fillna(0)
    pos = sem.groupby("semaine")["shorts"].sum().reindex(w.index).fillna(0)
    sh = float(w.mean() / w.std(ddof=1) * math.sqrt(52)) if w.std(ddof=1) > 0 else None
    bas, haut = bootstrap_moyenne(w.values, v["ic90_bootstrap"]["bloc_semaines"], v["ic90_bootstrap"]["tirages"], v["ic90_bootstrap"]["graine"])
    b = btc_hebdo(hs, w.index).reindex(w.index)
    ok = b.notna()
    X = np.c_[np.ones(ok.sum()), b[ok].values]
    coef = np.linalg.lstsq(X, w[ok].values, rcond=None)[0]
    cap = (1 + w).cumprod()
    dd = float((1 - cap / cap.cummax()).max())
    sh_l = lignes[(lignes.sens < 0) & (lignes.statut != "absent")].copy()
    gain = float(w.sum())
    par_nom = (sh_l["pnl_prix"] + sh_l["financement"]).groupby(sh_l["symbole"]).sum()
    par_mois = sem.groupby(sem["jour"].dt.strftime("%Y-%m"))["net"].sum()
    an = w.groupby(w.index.map(lambda p: p.start_time.year)).sum()
    meilleure = an.idxmax() if len(an) else None
    hors = an.drop(meilleure) if meilleure is not None else an
    R = {"semaines": len(w), "semaines_avec_position": int((pos > 0).sum()), "lignes": int(len(sh_l)),
         "net_cumule_simple": gain, "net_annualise": gain / (len(w) / 52), "sharpe_annualise": sh, "ic90_moyenne_hebdo": [bas, haut],
         "alpha_btc_annualise": float(coef[0] * 52), "beta_btc": float(coef[1]), "net_couts_doubles": float(w2.sum()), "drawdown_max": dd,
         "part_max_d_un_nom": float(par_nom.max() / gain) if gain > 0 and len(par_nom) else None, "nom_max": par_nom.idxmax() if len(par_nom) else None,
         "part_max_d_un_mois": float(par_mois.max() / gain) if gain > 0 else None, "mois_max": par_mois.idxmax() if len(par_mois) else None,
         "par_annee": {str(y): float(x) for y, x in an.items()}, "meilleure_annee": str(meilleure),
         "net_hors_meilleure_annee": float(hors.sum()), "statuts": lignes["statut"].value_counts().to_dict()}
    portes = {"sharpe_sup_1_72": (sh or -9) > v["sharpe_annualise_min_strict"], "ic90_borne_basse_positive": bas > v["ic90_bootstrap"]["borne_basse_min_strict"],
              "alpha_btc_positif": R["alpha_btc_annualise"] > v["alpha_btc_min_strict"], "couts_doubles_positifs": R["net_couts_doubles"] > v["couts_doubles_net_min_strict"],
              "drawdown_au_plus_40pct": dd <= v["drawdown_brut_100_max"], "au_moins_30_semaines": R["semaines_avec_position"] >= v["semaines_avec_position_min"],
              "au_moins_100_lignes": R["lignes"] >= v["lignes_min"],
              "concentration": gain > 0 and (R["part_max_d_un_nom"] or 9) <= v["part_max_d_un_nom"] and (R["part_max_d_un_mois"] or 9) <= v["part_max_d_un_mois"]}
    return R, {x: bool(y) for x, y in portes.items()}


# ---------------------------------------------------------------- données

def lire_heures(dossier: Path, sym: str):
    f1, fm = dossier / f"{sym}_1h.csv.gz", dossier / f"{sym}_marque_1h.csv.gz"
    if not f1.exists():
        return None
    k = pd.read_csv(f1)
    m = pd.read_csv(fm) if fm.exists() else pd.DataFrame(columns=["debut_ms", "haut", "bas"])
    d = pd.DataFrame({"open": k["ouv"].values, "clot": k["clot"].values}, index=pd.to_datetime(k["debut_ms"], unit="ms"))
    mm = pd.DataFrame({"marque_haut": m["haut"].values, "marque_bas": m["bas"].values}, index=pd.to_datetime(m["debut_ms"], unit="ms"))
    d = d.join(mm, how="left")
    d["marque_haut"] = d["marque_haut"].fillna(d["open"])        # heure sans marque : pas de déclenchement possible sur la marque
    d["marque_bas"] = d["marque_bas"].fillna(d["open"])
    return d[~d.index.duplicated()].sort_index()


def lire_financement(dossier: Path, sym: str):
    f = dossier / f"{sym}_financement.csv.gz"
    if not f.exists():
        return None
    x = pd.read_csv(f)
    return pd.Series(x["taux"].values, index=pd.to_datetime(x["horodatage_ms"], unit="ms")).sort_index()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--donnees", required=True)
    ap.add_argument("--sorties", default=str(ICI / "resultats"))
    a = ap.parse_args()
    cfg = verifier_gel(ICI / "config_strat13.json")
    don = Path(a.donnees)
    plan = json.loads((don / "plan_telechargement.json").read_text())
    vie = json.loads((ICI / "audit_replication_20261205T114319Z.json").read_text())["bybit"]["vie"]
    cot = pd.read_csv(ICI / "resultats" / "controle_bybit_cotations_20261205T132033Z.csv")
    classes = dict(zip(cot.symbole, cot.classe))
    sess = requests.Session()
    vol, L = {}, {}
    for s in plan["contrats"]:
        x = c.bybit_volumes(s, vie[s]["premier_jour_archive"], sess)
        if x is not None and (x > 0).any():
            vol[s], L[s] = x, x[x > 0].index.min()
    hs = {s: lire_heures(don, s) for s in list(vol) + [BTC]}
    fin = {s: lire_financement(don, s) for s in list(vol) + [BTC]}
    debut, fin_j = pd.Timestamp(cfg["periode"]["premier_jour_de_cohorte"]), pd.Timestamp(cfg["periode"]["dernier_jour_de_cohorte"])
    jours = pd.date_range(debut, fin_j, freq="D")
    R = {"genere_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "config_sha256": hashlib.sha256((ICI / "config_strat13.json").read_bytes()).hexdigest(),
         "contrats_avec_heures": sum(1 for s in vol if hs.get(s) is not None), "classes": {}}
    for cl in ("propre", "commune"):
        sub = {s: vol[s] for s in vol if classes.get(s) == cl}
        sel = {d: c.eligibles(sub, {s: L[s] for s in sub}, d) for d in jours}
        base, lb = jouer_sept_cohortes(sel, hs, fin, Couts(cfg), debut, fin_j)
        stress, ls = jouer_sept_cohortes(sel, hs, fin, Couts(cfg, stress=True), debut, fin_j)
        double, _ = jouer_sept_cohortes(sel, hs, fin, Couts(cfg, 2.0, stress=True), debut, fin_j)
        rs, portes = statistiques(stress, ls, hs, cfg, double)
        rb, _ = statistiques(base, lb, hs, cfg, double)
        R["classes"][cl] = {"stressee": rs, "base": {k: rb[k] for k in ("net_annualise", "sharpe_annualise", "drawdown_max")}, "portes": portes}
        out = Path(a.sorties)
        out.mkdir(parents=True, exist_ok=True)
        stress.groupby("semaine")["net"].sum().to_csv(out / f"verdict_{cl}_semaines_{R['genere_utc'].replace(':', '').replace('-', '')}.csv")
    p = R["classes"]["propre"]["portes"]
    R["verdict"] = "favorable" if all(p.values()) else "rejetee"
    (Path(a.sorties) / f"verdict_{R['genere_utc'].replace(':', '').replace('-', '')}.json").write_text(json.dumps(R, indent=1, ensure_ascii=False, default=str))
    print(json.dumps({"verdict": R["verdict"], "portes_propres": p, "propres": {k: R["classes"]["propre"]["stressee"][k] for k in
                      ("sharpe_annualise", "net_annualise", "alpha_btc_annualise", "drawdown_max", "lignes", "semaines_avec_position", "par_annee", "net_hors_meilleure_annee")}},
                     ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
