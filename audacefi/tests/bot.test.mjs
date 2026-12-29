// Bugs 2, 3, 4 et 6 sur le vrai bot.mjs, avec un faux réseau (tests/bac.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { AAA, BBB, USDC, lancer } from "./bac.mjs";

const hausse = { audace: 1, marche: 1, devis: 1, monte: true };
const calme = { audace: 2, marche: 2, devis: 2 };
const pos = (symbol, entry) => ({ entry, peak: entry, openedAt: Date.now() - 60e3, symbol, entrySource: "audacefi" });
const opts = { concurrency: true, timeout: 90000 };

test("bot.mjs", { concurrency: true }, async (t) => {
  const e = (nom, conf, corps) => t.test(nom, opts, async () => { const b = lancer(conf); try { await corps(b); } finally { b.fermer(); } });
  await Promise.all([
    e("témoin : sans veille, le signal est acheté normalement", { scenario: { prix: { [AAA]: hausse } } }, async (b) => {
      await b.attendre(() => b.etat().positions?.[AAA]);
      assert.equal(b.etat().positions[AAA].entry, 1);
      assert.equal(b.evts().filter((x) => x.type === "diffusion").length, 1);
    }),

    e("bug 2 : veille demandée pendant le contrôle du coffre, aucun achat", { scenario: { prix: { [AAA]: hausse }, veillePendant: "coffre" } }, async (b) => {
      await b.attendre(() => b.veille() && b.etat().lastCycleAt);
      await new Promise((r) => setTimeout(r, 1500));
      assert.deepEqual(b.evts().filter((x) => x.type === "intention"), []);
      assert.equal(b.veille(), "ok");
    }),

    ...["intention", "devis", "signature"].map((etape) =>
      e(`bug 2 : veille demandée pendant l'étape « ${etape} », achat abandonné avant diffusion`, { scenario: { prix: { [AAA]: hausse }, veillePendant: etape } }, async (b) => {
        await b.attendre(() => b.veille() && b.etat().lastCycleAt);
        await new Promise((r) => setTimeout(r, 1500));
        assert.deepEqual(b.evts().filter((x) => x.type === "diffusion"), []);
        assert.equal(b.evts().find((x) => x.type === "resultat").status, "failed");
        assert.equal(b.veille(), "ok");
        assert.equal(b.etat().cooldowns[AAA], undefined, "pas de pause sur le jeton, il n'y est pour rien");
      })),

    e("bug 3 : achat de 25 s en cours, vendu avant « veille-ok », et l'autre position part sans attendre",
      { scenario: { soldes: { [USDC]: 10000, [BBB]: 500 }, prix: { [AAA]: hausse, [BBB]: calme }, veillePendant: "cosign", lenteurAchatMs: 25000 }, etat: { positions: { [BBB]: pos("BBB", 2) } } }, async (b) => {
        await b.attendre(() => b.veille(), 60000);
        const ev = b.evts(), veille = ev.find((x) => x.type === "veille").t;
        const vendu = (m) => ev.find((x) => x.type === "execute" && x.side === "sell" && x.mint === m);
        assert.ok(vendu(AAA), "l'achat terminé après 25 s doit être revendu");
        assert.ok(vendu(BBB).t - veille < 5000, "la position déjà ouverte est vendue tout de suite");
        assert.equal(b.veille(), "ok");
        assert.deepEqual(b.etat().positions, {});
      }),

    e("bug 3 : achat plus long que l'attente, jamais « veille-ok », vendu dès qu'il se termine",
      { scenario: { prix: { [AAA]: hausse }, veillePendant: "cosign", lenteurAchatMs: 40000 } }, async (b) => {
        await b.attendre(() => b.veille(), 60000);
        assert.equal(b.veille(), "echec");
        await b.attendre(() => b.evts().some((x) => x.type === "execute" && x.side === "sell" && x.mint === AAA), 30000);
      }),

    e("bug 3 : achat exécuté mais pas encore confirmé, vendu une seule fois et « veille-ok »",
      { scenario: { prix: { [AAA]: hausse }, veillePendant: "confirmation", lenteurConfirmationMs: 3000 } }, async (b) => {
        await b.attendre(() => b.veille(), 30000);
        assert.equal(b.veille(), "ok");
        assert.equal(b.evts().filter((x) => x.type === "execute" && x.side === "sell").length, 1);
        assert.deepEqual(b.etat().positions, {});
      }),

    e("bug 4 : aucun prix de référence, vente refusée et signalée",
      { scenario: { soldes: { [USDC]: 10000, [BBB]: 500 }, prix: { [BBB]: { ...calme, devis: 0.2 } }, audaceEnPanne: true, marcheEnPanne: true }, etat: { positions: { [BBB]: pos("BBB", 2) } } }, async (b) => {
        await b.attendre(() => /stops non vérifiés/.test(b.log()));
        b.signal("SIGUSR1");
        await b.attendre(() => b.veille());
        assert.deepEqual(b.evts().filter((x) => x.type === "intention"), []);
        assert.equal(b.veille(), "echec");
        assert.match(b.log(), /sans prix de référence/);
      }),

    e("bug 4 : prix AudaceFI en panne, le prix du marché sert de référence et la vente passe",
      { scenario: { soldes: { [USDC]: 10000, [BBB]: 500 }, prix: { [BBB]: calme }, audaceEnPanne: true }, etat: { positions: { [BBB]: pos("BBB", 2) } } }, async (b) => {
        await b.attendre(() => /garde BBB/.test(b.log()));
        b.signal("SIGUSR1");
        await b.attendre(() => b.veille());
        assert.equal(b.veille(), "ok");
        assert.ok(b.evts().some((x) => x.type === "execute" && x.side === "sell"));
      }),

    e("bug 4 : prix AudaceFI en panne et devis à -90 %, vente refusée",
      { scenario: { soldes: { [USDC]: 10000, [BBB]: 500 }, prix: { [BBB]: { ...calme, devis: 0.2 } }, audaceEnPanne: true }, etat: { positions: { [BBB]: pos("BBB", 2) } } }, async (b) => {
        await b.attendre(() => /garde BBB/.test(b.log()));
        b.signal("SIGUSR1");
        await b.attendre(() => b.veille());
        assert.equal(b.veille(), "echec");
        assert.deepEqual(b.evts().filter((x) => x.type === "diffusion"), []);
      }),

    e("bug 4 : les deux sources en panne, le dernier prix vu il y a 10 min sert de référence",
      { scenario: { soldes: { [USDC]: 10000, [BBB]: 500 }, prix: { [BBB]: calme }, audaceEnPanne: true, marcheEnPanne: true }, etat: { positions: { [BBB]: pos("BBB", 2) }, lastPx: { [BBB]: { p: 2, t: Date.now() - 600e3 } } } }, async (b) => {
        await b.attendre(() => /stops non vérifiés/.test(b.log()));
        b.signal("SIGUSR1");
        await b.attendre(() => b.veille());
        assert.equal(b.veille(), "ok");
      }),

    e("bug 6 : journal illisible, le cycle continue, aucun achat, puis le vrai prix d'entrée revient",
      { cycleSec: 2, scenario: { soldes: { [USDC]: 10000, [BBB]: 500 }, prix: { [AAA]: hausse, [BBB]: calme } },
        ordres: JSON.stringify({ ts: new Date(Date.now() - 3.6e6).toISOString(), side: "buy", token: "BBB", tokenMainnet: BBB, priceUsd: 1.98, amountOut: 500, intentId: "x", status: "confirmed" }) + "\n",
        avant: (d) => chmodSync(join(d, "journal/trades.jsonl"), 0o000) }, async (b) => {
        await b.attendre(() => / garde /.test(b.log()) && b.etat().positions?.[BBB]); // sans marché, le bot affiche l'adresse du jeton
        assert.match(b.log(), /ALERTE.*journal des ordres illisible/);
        assert.equal(b.etat().positions[BBB].entryUnknown, true);
        await new Promise((r) => setTimeout(r, 2500));
        assert.deepEqual(b.evts().filter((x) => x.type === "intention"), [], "aucun achat");
        chmodSync(join(b.J, "trades.jsonl"), 0o600);
        await b.attendre(() => b.etat().positions[BBB].entry === 1.98);
        assert.equal(b.etat().positions[BBB].entryUnknown, undefined);
      }),
  ]);
});

