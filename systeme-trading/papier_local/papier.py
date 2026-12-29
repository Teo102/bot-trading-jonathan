#!/usr/bin/env python3
"""Suivi papier local de STRAT-09 et collecte de STRAT-14. Aucun ordre, aucune clé, capital nul : lectures publiques de Binance.

  python papier.py passage        un passage (à lancer aux minutes 2, 12 et 22 de chaque heure)
  python papier.py etat           état et prochaines décisions, heure de Paris
  python papier.py installer      Mac : tâche launchd ; Linux : affiche la ligne de crontab
  python papier.py desinstaller   retire la tâche du Mac (les journaux restent)

STRAT-09 : le code figé est lancé tel quel, seulement si ses empreintes sont celles du gel.
STRAT-14 : règles non figées. On note le carnet et les signaux de 03:00 New York, jamais une issue.
"""
import csv, datetime as dt, fcntl, hashlib, json, os, plistlib, subprocess, sys
from pathlib import Path
from zoneinfo import ZoneInfo

ICI = Path(__file__).resolve().parent
S09, S14 = ICI.parent / "strategies/STRAT-20261119-09", ICI.parent / "strategies/STRAT-20261205-14"
D09, D14 = ICI / "donnees/week_end09", ICI / "donnees/nuit14"
SHA_CONFIG = "7bd0f02b915a69497273468e3747547e0ecffb510e3126b0f0bf3bede2191c14"      # gel du 23/11/2026
NOM = "com.teo.papier-marche-ferme"
PLIST = Path.home() / f"Library/LaunchAgents/{NOM}.plist"
UTC, PARIS = dt.timezone.utc, ZoneInfo("Europe/Paris")
PREMIERE_NUIT, FENETRE = dt.date(2026, 12, 29), dt.timedelta(minutes=30)
# Jours sans séance pleine du NYSE (2026 : contrôle du 05/12 ; 2027 : configuration figée de STRAT-09, plus Thanksgiving)
SANS_SEANCE = {dt.date(2026, 12, 24), dt.date(2026, 12, 25)} | {dt.date(2027, m, j) for m, j in
               ((1, 1), (1, 18), (2, 15), (3, 26), (5, 31), (6, 18), (7, 5), (9, 6), (11, 25), (11, 26), (12, 24))}
sys.path[:0] = [str(S09), str(S14)]


def maintenant():
    return dt.datetime.now(UTC).replace(tzinfo=None)


def sha(f):
    return hashlib.sha256(Path(f).read_bytes()).hexdigest()


def verifier_gel():
    if sha(S09 / "config_week_end09.json") != SHA_CONFIG:
        raise SystemExit("STRAT-09 : configuration différente du gel, rien n'est lancé")
    for f, h in json.loads((S09 / "config_week_end09.json").read_text())["gel"]["sha256_code"].items():
        if sha(S09 / f) != h:
            raise SystemExit(f"STRAT-09 : {f} différent du gel, rien n'est lancé")


def nuit_comptee(d):
    return d.weekday() <= 3 and d not in SANS_SEANCE and d + dt.timedelta(days=1) not in SANS_SEANCE


def collecter14(t, src=None, carnet=None, sorties=D14):
    """Dans les 30 minutes après 03:00 New York : carnet et signaux provisoires. Une nuit ratée est notée « manque »."""
    import controle_nuit14 as c14, controle_week_end09 as ctl, paper_week_end09 as pap, releve_carnet09 as rel
    univers = (S14 / "resultats/univers_nuit_20261205T125248Z.txt").read_text().split() + c14.TEMOINS
    P = pap.Ajout(sorties / "passages14.csv", ["nuit", "statut", "ecrit_utc", "carnets", "signaux"], ["nuit"])
    faits, d = P.cles(), PREMIERE_NUIT
    while (dec := c14.calendrier_nuit(d)["decision"]) <= t:
        if nuit_comptee(d) and (str(d),) not in faits:
            ecrit = t.strftime("%Y-%m-%dT%H:%M:%SZ")
            if t >= dec + FENETRE:
                P.ajouter([{"nuit": d, "statut": "manque", "ecrit_utc": ecrit}])
            else:
                src = src or pap.Source()
                carnet = carnet or (lambda s: src._get("/fapi/v1/depth", {"symbol": s, "limit": 1000}))
                L = []
                for s in univers:                                     # le carnet d'abord, au plus près de 03:00
                    k = carnet(s)
                    if k and (m := rel.mesurer(k)):
                        L.append({"nuit": d, "symbole": s, "utc": maintenant().strftime("%Y-%m-%dT%H:%M:%SZ"), **m})
                S = []
                for s in univers:
                    df = src.contrat(s, "1h", ctl.ny(d - dt.timedelta(days=75), 0), dec)
                    if len(df) and (e := c14.evenement(df, d)):
                        S.append({"nuit": d, "symbole": s, "ecrit_utc": ecrit, "p_cloture": df.open[c14.calendrier_nuit(d)["cloture"]],
                                  "p_decision": df.open[dec], "rapport": e["rapport"], "signal": int(e["signal"]), "sens": e["sens"]})
                if L:
                    pap.Ajout(sorties / "carnets14.csv", list(L[0]), ["nuit", "symbole"]).ajouter(L)
                if S:
                    pap.Ajout(sorties / "signaux14.csv", list(S[0]), ["nuit", "symbole"]).ajouter(S)
                P.ajouter([{"nuit": d, "statut": "ecrit" if L and S else "vide", "ecrit_utc": ecrit, "carnets": len(L), "signaux": sum(x["signal"] for x in S)}])
        d += dt.timedelta(days=1)


def passage():
    for x in (D09, D14):
        x.mkdir(parents=True, exist_ok=True)
    with open(ICI / "donnees/.verrou", "w") as v:
        try:
            fcntl.flock(v, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("un passage tourne déjà")
        rc = 0
        try:                                                           # STRAT-14 d'abord : son carnet se lit à l'heure
            collecter14(maintenant())
        except Exception as e:
            rc = 1
            print(f"{maintenant():%FT%TZ} STRAT-14 : {type(e).__name__} {e}")
        verifier_gel()
        r = subprocess.run([sys.executable, "-B", "-W", "ignore", str(S09 / "paper_week_end09.py"), "--donnees", str(D09), "--sorties", str(D09)], cwd=S09)
    sys.exit(r.returncode or rc)


def etat():
    import controle_nuit14 as c14, controle_week_end09 as ctl, paper_week_end09 as pap
    t, cfg = maintenant(), pap.Config(S09 / "config_week_end09.json")
    paris = lambda x: x.replace(tzinfo=UTC).astimezone(PARIS).strftime("%d/%m/%Y à %H:%M")
    lire = lambda f: list(csv.DictReader(f.open())) if f.exists() else []
    s = [x for x in lire(D09 / "semaines.csv") if x["exclu"] == "0"]
    print(f"STRAT-09 : {len(s)} week-ends comptés sur 52, dont {sum(int(x['incidents']) > 0 for x in s)} avec incident ; "
          f"{sum(int(x['positions']) for x in s)} positions ; somme stressée {sum(float(x['stressee']) for x in s):+.2%}")
    n = lire(D14 / "passages14.csv")
    print(f"STRAT-14 : {sum(x['statut'] == 'ecrit' for x in n)} nuits relevées, {sum(x['statut'] != 'ecrit' for x in n)} ratées")
    v, w = cfg.premier, []
    while len(w) < 1:
        if not cfg.exclu(v) and ctl.calendrier(v, "act")["decision"] > t:
            w.append(v)
        v += dt.timedelta(weeks=1)
    d = t.date() - dt.timedelta(days=1)
    while not (nuit_comptee(d) and c14.calendrier_nuit(d)["decision"] > t):
        d += dt.timedelta(days=1)
    print("Le Mac doit être allumé et éveillé dans les 20 minutes qui suivent, heure de Paris :")
    print(f"  STRAT-14, prochaine nuit : {paris(c14.calendrier_nuit(d)['decision'])}")
    print(f"  STRAT-09, matières premières : {paris(ctl.calendrier(w[0], 'mp')['decision'])}")
    print(f"  STRAT-09, actions : {paris(ctl.calendrier(w[0], 'act')['decision'])}")
    if sys.platform == "darwin":
        print("Tâche automatique :", "installée" if PLIST.exists() else "non installée")


def installer():
    if sys.platform != "darwin":
        return print(f"2,12,22 * * * * '{sys.executable}' -B '{ICI / 'papier.py'}' passage >> '{ICI / 'donnees/passages.log'}' 2>&1")
    verifier_gel()
    log = str(ICI / "donnees/passages.log")
    PLIST.write_bytes(plistlib.dumps({"Label": NOM, "ProgramArguments": [sys.executable, "-B", str(ICI / "papier.py"), "passage"],
                                      "StartCalendarInterval": [{"Minute": m} for m in (2, 12, 22)], "StandardOutPath": log, "StandardErrorPath": log}))
    subprocess.run(["launchctl", "bootstrap", f"gui/{os.getuid()}", str(PLIST)], check=True)
    print("tâche installée :", PLIST)


def desinstaller():
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{NOM}"])
    PLIST.unlink(missing_ok=True)
    print("tâche retirée, journaux conservés dans", ICI / "donnees")


if __name__ == "__main__":
    actions = {f.__name__: f for f in (passage, etat, installer, desinstaller)}
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        raise SystemExit(__doc__)
    actions[sys.argv[1]]()
