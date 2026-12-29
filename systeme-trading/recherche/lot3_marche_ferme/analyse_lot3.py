#!/usr/bin/env python3
"""Lecture de STRAT-09 (24 week-ends + 3 reconstitués) et de STRAT-14 (développement seul). Voir PROTOCOLE.md.
Aucun ordre, aucune clé : API publique de Binance. STRAT-09 passe par les fonctions figées, non modifiées.
Usage : python -B analyse_lot3.py 09 | 14    (deux parties indépendantes ; télécharge vers cache/, écrit resultats/)"""
import datetime as dt, hashlib, json, pickle, sys
from pathlib import Path
import numpy as np, pandas as pd

ICI = Path(__file__).resolve().parent
S09, S14 = ICI.parents[1] / "strategies/STRAT-20261119-09", ICI.parents[1] / "strategies/STRAT-20261205-14"
sys.path[:0] = [str(S09), str(S14)]
import controle_week_end09 as ctl, paper_week_end09 as pap, controle_nuit14 as c14

H = dt.timedelta(hours=1)
FIN_DEV14 = dt.date(2026, 7, 31)
UNIVERS14 = (S14 / "resultats/univers_nuit_20261205T125248Z.txt").read_text().split()
GRAPPE14 = {x + "USDT" for x in "DRAM INTC MU NVDA SNDK SOXL AMD AVGO MRVL TSM WDC LITE COHR AAOI AXTI CBRS".split()}
RNG = np.random.default_rng(20261229)


class SourceCache(pap.Source):
    """Source du papier, avec un cache disque : une même requête n'est faite qu'une fois."""
    def _get(self, chemin, params):
        f = ICI / "cache" / (hashlib.sha256(json.dumps([chemin, params], sort_keys=True).encode()).hexdigest()[:24] + ".pkl")
        if f.exists():
            return pickle.loads(f.read_bytes())
        r = super()._get(chemin, params)
        f.parent.mkdir(exist_ok=True)
        f.write_bytes(pickle.dumps(r))
        return r

    def _heures(self, chemin, cle, sym, debut, fin):
        """Bougies 1 h par blocs fixes de 60 jours, lus une seule fois ; jamais au-delà de `limite` (bloc fermé de STRAT-14)."""
        if not hasattr(self, "mem"):
            self.mem = {}
        assert self.limite is None or fin <= self.limite, "lecture au-delà de la limite"
        pas, L = dt.timedelta(days=60), []
        t = dt.datetime(2025, 11, 1)
        while t <= fin:
            if t + pas > debut:
                f = t + pas - H if self.limite is None else min(t + pas - H, self.limite)
                f = min(f, self.maintenant)
                k = (chemin, sym, t)
                if k not in self.mem:
                    self.mem[k] = self._bougies(chemin, cle, sym, "1h", t, f)
                L.append(self.mem[k])
            t += pas
        L = [x for x in L if len(x)]
        if not L:
            return pd.DataFrame({"open": [], "high": [], "low": []}, index=pd.DatetimeIndex([]))
        x = pd.concat(L)
        return x[(x.index >= debut) & (x.index <= fin)]

    limite, maintenant = None, dt.datetime(2026, 12, 29)

    def contrat(self, sym, i, debut, fin):
        return self._heures("/fapi/v1/klines", "symbol", sym, debut, fin) if i == "1h" else super().contrat(sym, i, debut, fin)

    def marque(self, sym, i, debut, fin):
        return self._heures("/fapi/v1/markPriceKlines", "symbol", sym, debut, fin) if i == "1h" else super().marque(sym, i, debut, fin)

    def indice(self, sym, debut, fin):
        return self._heures("/fapi/v1/indexPriceKlines", "pair", sym, debut, fin)


def ic90(valeurs, stat=np.mean, n=10_000):
    v = np.asarray(valeurs, float)
    if len(v) < 5:
        return [None, None]
    t = [stat(v[RNG.integers(0, len(v), len(v))]) for _ in range(n)]
    return [float(np.quantile(t, .05)), float(np.quantile(t, .95))]


def pente(ev, n=4000):
    """Pente du mouvement suivant sur M, tous événements, intervalle par tirage de périodes entières."""
    g = [(x.M.to_numpy(), x.suite.to_numpy()) for _, x in ev.dropna(subset=["suite"]).groupby("periode")]
    def b(L):
        m, s = np.concatenate([a for a, _ in L]), np.concatenate([a for _, a in L])
        return float(np.cov(m, s)[0, 1] / np.var(m, ddof=1))
    t = [b([g[i] for i in RNG.integers(0, len(g), len(g))]) for _ in range(n)]
    return {"pente": b(g), "ic90": [float(np.quantile(t, .05)), float(np.quantile(t, .95))], "evenements": int(sum(len(a) for a, _ in g)), "periodes": len(g)}


def contraire(marque, sens, entree, t0, t1):
    """Pire mouvement contre la position sur la marque, bornes [t0, t1[ ; négatif = perte latente."""
    m = marque[(marque.index >= t0) & (marque.index < t1)]
    return float(min(0, (m.low.min() if sens > 0 else m.high.max()) / entree * sens - sens)) if len(m) else None


# ------------------------------------------------------------------ STRAT-09, fonctions figées
def rejouer09(cfg, src, vendredis):
    pos, evts = [], []
    for v in vendredis:
        pris = {}
        for g in pap.ORDRE:
            c = ctl.calendrier(v, pap.CAL[g])
            ev = {}
            for s in cfg.univers[g]:
                df = src.contrat(s, "1h", ctl.ny(v - dt.timedelta(days=75), 0), c["decision"])
                e = pap.evenement(df, v, pap.CAL[g], cfg.k)
                if e:
                    ev[s] = e
            tri = sorted(((s, e["rapport"]) for s, e in ev.items() if e["signal"]), key=lambda x: (-x[1], x[0]))
            ret = pap.choisir(tri, cfg.K - pris.get(pap.PRECEDENT.get(g), 0), cfg.grappe if g == "act" else set(), cfg.max_grappe)
            pris[g] = len(ret)
            ecrit = c["decision"] + dt.timedelta(minutes=2, seconds=2)
            for s, e in ev.items():
                k = src.contrat(s, "1h", c["sortie"], c["sortie"])
                p2 = float(k.open.iloc[0]) if len(k) else np.nan
                evts.append({"periode": str(v), "groupe": g, "symbole": s, "M": e["M"], "sigma": e["sigma"], "rapport": e["rapport"],
                             "signal": bool(e["signal"]), "retenu": s in ret, "suite": p2 / e["p_decision"] - 1})
                if s in ret:
                    sig = {"symbole": s, "sens": e["sens"], "sigma": e["sigma"], "ecrit_utc": ecrit.strftime("%Y-%m-%dT%H:%M:%SZ")}
                    p = pap.jouer_position(cfg, src, sig, v, g, c["sortie"] + pap.DELAI_POSITIONS)
                    if p is None:
                        print("position sans prix", v, g, s); continue
                    p = {k_: (float(x) if k_ not in ("vendredi", "groupe", "symbole", "statut", "t_entree", "t_sortie", "calcule_utc") else x) for k_, x in p.items()}
                    m = src.marque(s, "1h", c["decision"], c["sortie"])
                    p.update(periode=str(v), M=e["M"], contraire=contraire(m, p["sens"], p["entree"], c["decision"], c["sortie"]))
                    pos.append(p)
    return pd.DataFrame(pos), pd.DataFrame(evts)


# ------------------------------------------------------------------ STRAT-14, règles proposées
def jouer14(cfg, src, s, e, d, k=0.75, m=2.0):
    c = c14.calendrier_nuit(d)
    kh = src.contrat(s, "1h", c["decision"], c["sortie"])
    if c["decision"] not in kh.index or c["sortie"] not in kh.index:
        return None
    sens, entree = e["sens"], float(kh.open[c["decision"]])
    marque = src.marque(s, "1h", c["decision"], c["sortie"] - H)
    niveau = entree * (1 - sens * m * k * e["sigma"])
    st = pap.chercher_stop(marque, sens, niveau)
    if st:
        t_s, sb, ss, g_s, statut = *st, cfg.g_stop, "stop"
    else:
        t_s, sb, g_s, statut = c["sortie"], float(kh.open[c["sortie"]]), cfg.g_sortie, "sortie"
        ss = sb
    fin = sum(-sens * r for t, r in src.financement(s, c["decision"], t_s) if c["decision"] < t <= t_s)
    bb, bs, co = sens * (sb / entree - 1), sens * (ss / entree - 1), 2 * cfg.frais + cfg.g_entree + g_s
    return {"periode": str(d), "symbole": s, "sens": sens, "sigma": e["sigma"], "M": e["M"], "entree": entree, "statut": statut,
            "brut_base": bb, "brut_stressee": bs, "financement": fin, "net_base": bb - co + fin, "net_stressee": bs - co + fin,
            "net_couts_doubles": bb - 2 * co + fin, "contraire": contraire(marque, sens, entree, c["decision"], c["sortie"])}


def evt14(df, d, k=0.75):
    e = c14.evenement(df, d, k)
    if e is None:
        return None
    c = c14.calendrier_nuit(d)
    e["M"] = float(df.open[c["decision"]] / df.open[c["cloture"]] - 1)
    e["sigma"] = ctl.sigma(ctl.couper(df, c["decision"]), d, "act")
    return e


def rejouer14(cfg, src, nuits, univers=UNIVERS14):
    assert max(nuits) <= FIN_DEV14, "bloc de validation fermé"
    fin = c14.calendrier_nuit(max(nuits))["sortie"]          # rien n'est téléchargé après la dernière sortie du développement
    data = {s: src.contrat(s, "1h", ctl.ny(c14.PREMIER_JOUR - dt.timedelta(days=75), 0), fin) for s in list(univers) + c14.TEMOINS}
    pos, evts = [], []
    for d in nuits:
        for groupe, syms, grappe in (("act", univers, GRAPPE14), ("temoin", c14.TEMOINS, set())):
            ev = {s: evt14(data[s], d) for s in syms if len(data[s])}
            ev = {s: e for s, e in ev.items() if e}
            ret = c14.plafonner([(s, e["rapport"]) for s, e in ev.items() if e["signal"]], grappe=grappe)
            for s, e in ev.items():
                p2 = data[s].open.get(c14.calendrier_nuit(d)["sortie"], np.nan)
                p1 = data[s].open[c14.calendrier_nuit(d)["decision"]]
                evts.append({"periode": str(d), "groupe": groupe, "symbole": s, "M": e["M"], "sigma": e["sigma"], "rapport": e["rapport"],
                             "signal": bool(e["signal"]), "retenu": s in ret, "suite": p2 / p1 - 1})
                if s in ret:
                    p = jouer14(cfg, src, s, e, d)
                    if p is None:
                        print("position sans prix", d, s); continue
                    pos.append({**p, "groupe": groupe})
    return pd.DataFrame(pos), pd.DataFrame(evts)


# ------------------------------------------------------------------ mesures
def bilan(pos, evts, periodes, K=6, part_max_periode=.25, an=52):
    t = pos.groupe.str.startswith("temoin")
    P, T = pos[~t], pos[t]
    idx = [str(x) for x in periodes]
    serie = lambda X, c: (X.groupby("periode")[c].sum() / K).reindex(idx, fill_value=0.0)
    st, ba, cd, tm = serie(P, "net_stressee"), serie(P, "net_base"), serie(P, "net_couts_doubles"), serie(T, "net_base")
    actifs = P.periode.nunique()
    gain, par_c = float(st.sum()), P.groupby("symbole").net_stressee.sum() / K
    ic_m, ic_b = ic90(st), ic90((P.groupby("periode").brut_base.sum() / K).reindex(idx, fill_value=0.0))
    cap = np.r_[1.0, np.cumprod(1 + st.to_numpy())]
    e = evts[~evts.groupe.str.startswith("temoin")]
    q = lambda x: {str(a): float(np.quantile(x, a)) for a in (.05, .25, .5, .75, .95)}
    r = {"periodes": len(idx), "periodes_actives": int(actifs), "positions": len(P), "signaux": int(e.signal.sum()), "evenements": len(e),
         "ecart_abs_tous": q(e.M.abs()), "ecart_abs_positions": q(P.M.abs()),
         "part_reprise_mediane": float((P.brut_base / P.M.abs()).median()), "part_reprise_ponderee": float(P.brut_base.sum() / P.M.abs().sum()),
         "pente_tous_evenements": pente(e),
         "brut_moyen_position": float(P.brut_base.mean()), "net_moyen_base": float(P.net_base.mean()), "net_moyen_stresse": float(P.net_stressee.mean()),
         "net_median_stresse": float(P.net_stressee.median()), "gagnants_net": float((P.net_stressee > 0).mean()), "quantiles_net_stresse": q(P.net_stressee),
         "pire": P.nsmallest(3, "net_stressee")[["periode", "symbole", "net_stressee"]].values.tolist(),
         "meilleures": P.nlargest(3, "net_stressee")[["periode", "symbole", "net_stressee"]].values.tolist(),
         "financement_moyen": float(P.financement.mean()), "stops": int((P.statut == "stop").sum()),
         "mouvement_contraire": q(P.contraire.dropna()), "mouvement_contraire_pire": float(P.contraire.min()),
         "somme": {"base": float(ba.sum()), "stressee": gain, "couts_doubles": float(cd.sum()), "temoin": float(tm.sum()), "temoin_positions": len(T),
                   "brut": float(P.brut_base.sum() / K)},
         "ic90_net_par_periode": ic_m, "ic90_brut_par_periode": ic_b, "sharpe_annualise": float(st.mean() / st.std(ddof=1) * np.sqrt(an)) if st.std() > 0 else None,
         "baisse_max": float(np.max(1 - cap / np.maximum.accumulate(cap))),
         "pire_periode": [st.idxmin(), float(st.min())], "meilleure_periode": [st.idxmax(), float(st.max())],
         "achats": [int((P.sens > 0).sum()), float(P[P.sens > 0].net_stressee.mean())], "ventes": [int((P.sens < 0).sum()), float(P[P.sens < 0].net_stressee.mean())]}
    r["portes"] = {"net_stresse_positif": gain > 0, "couts_doubles_positifs": float(cd.sum()) > 0, "temoin_sous_la_moitie": float(tm.sum()) < gain / 2,
                   "borne_basse_positive": ic_m[0] is not None and ic_m[0] > 0,
                   "contrat_sous_30pct": gain > 0 and float(par_c.max()) <= .30 * gain, "periode_sous_plafond": gain > 0 and float(st.max()) <= part_max_periode * gain}
    r["mot"] = "mort" if r["brut_moyen_position"] <= 0 or (ic_m[1] is not None and ic_m[1] < 0) else "vivant" if all(r["portes"].values()) else "faible"
    return r


def ancrage(src, syms, debut, fin):
    """Écart contrat / indice, heures pleines de séance (10:00 à 16:00 New York, lundi à vendredi hors fériés) et heures fermées."""
    out = {}
    for s in syms:
        a, b = src.contrat(s, "1h", debut, fin), src.indice(s, debut, fin)
        x = (a.open / b.open - 1).dropna()
        ny = x.index.tz_localize("UTC").tz_convert("America/New_York")
        ouvre = np.array([t.weekday() < 5 and 10 <= t.hour < 16 and t.date() not in c14.SANS_SEANCE_PLEINE for t in ny])
        f = lambda y: {"mediane": float(y.abs().median()), "q99": float(y.abs().quantile(.99)), "max": float(y.abs().max())} if len(y) else None
        out[s] = {"seance": f(x[ouvre]), "ferme": f(x[~ouvre])}
    return out


def partie09(cfg, src, out):
    V = [ctl.PREMIER_VENDREDI + dt.timedelta(weeks=i) for i in range(28)]
    V = [v for v in V if v <= ctl.DERNIER_VENDREDI and not ctl.exclu(v)]
    p, e = rejouer09(cfg, src, V)
    p.to_csv(out / "positions09.csv", index=False); e.to_csv(out / "evenements09.csv", index=False)
    res = {"strat09": bilan(p, e, V)}
    W = [dt.date(2026, 12, 4), dt.date(2026, 12, 11), dt.date(2026, 12, 18)]
    pw, ew = rejouer09(cfg, src, W)
    pw.to_csv(out / "reconstitution09_coupure.csv", index=False); ew.to_csv(out / "reconstitution09_evenements.csv", index=False)
    pw, ew = pw[~pw.groupe.str.startswith("temoin")], ew[~ew.groupe.str.startswith("temoin")]
    res["reconstitution_coupure"] = {str(w): {"signaux": int(ew[ew.periode == str(w)].signal.sum()), "positions": int((pw.periode == str(w)).sum()),
        **{c: float(pw[pw.periode == str(w)][c].sum() / 6) for c in ("net_base", "net_stressee")}} for w in W}
    return res


def partie14(cfg, src, out):
    N = [d for d in c14.nuits() if d <= FIN_DEV14]
    src.limite = c14.calendrier_nuit(max(N))["sortie"]
    p, e = rejouer14(cfg, src, N)
    p.to_csv(out / "positions14_dev.csv", index=False); e.to_csv(out / "evenements14_dev.csv", index=False)
    return {"strat14_dev": bilan(p, e, N, part_max_periode=.15, an=200),
            "ancrage": ancrage(src, cfg.univers["mp"] + cfg.univers["act"], dt.datetime(2026, 5, 8), src.limite)}


def main():
    quoi, cfg, out = sys.argv[1], pap.Config(S09 / "config_week_end09.json"), ICI / "resultats"
    res = {"genere_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), **{"09": partie09, "14": partie14}[quoi](cfg, SourceCache(), out)}
    (out / f"resultats{quoi}.json").write_text(json.dumps(res, indent=1, ensure_ascii=False))
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
