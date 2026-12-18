// Rejeu des 19 trades de la saison 5 (tableau d'analyse.mjs du 14/12) avec les règles ajoutées depuis.
// size ≈ 15 % du capital (≈1 490 USDC). best = meilleur gain vu pendant la détention, en %.
const T = [
  ["12-07 13:56","MET",-0.3,-66,"12h"],["12-07 11:03","jellyjelly",2.5,25,"12h"],["12-08 06:31","ANSEM",2.0,0,"stop"],
  ["12-08 06:20","ACT",6.4,80,"suiveur"],["12-08 07:58","BOME",5.4,-53,"12h"],["12-08 09:09","jellyjelly",4.5,24,"12h",{rachat:"sortie 08/12 06:33"}],
  ["12-09 00:13","CLOUD",1.5,-80,"stop"],["12-09 03:13","ANTFUN",15.1,152,"suiveur"],["12-09 06:24","USELESS",8.9,50,"suiveur"],
  ["12-09 00:02","CARDS",5.7,25,"12h"],["12-09 10:27","BP",1.4,1,"12h"],["12-10 00:03","ZEC",1.8,-1,"12h"],
  ["12-10 00:30","USELESS",1.0,-29,"12h",{rachat:"sortie 09/12 10:15"}],["12-10 13:59","TROLL",2.1,-79,"stop"],["12-10 12:59","BIRB",0.6,-42,"12h"],
  ["12-11 05:45","ACT",-0.6,-79,"stop",{act:true}],["12-11 01:34","jellyjelly",3.9,-33,"12h"],["12-11 09:12","BIRB",0.3,-79,"stop",{rachat:"sortie 11/12 00:59"}],
  ["12-11 15:57","cbBTC",1.5,14,"12h"],
];
const SIZE = 1490, TP = 6, FEE = 0.001;
let avant = 0, apres = 0, swapsAvant = 0, swapsApres = 0;
const lignes = [];
for (const [ts, sym, best, pnl, why, o = {}] of T) {
  avant += pnl; swapsAvant += 2;
  let n = pnl, note = "inchangé", sw = 2;
  if (o.rachat) { n = 0; sw = 0; note = `supprimé (rachat < 24 h, ${o.rachat})`; }
  else if (o.act) { n = 154; note = "remplacé par l'achat d'ACT à 03:45 refusé à tort (résultat du témoin)"; }
  else if (best >= TP) {
    const fin = pnl / SIZE * 100; // gain final en %
    n = SIZE / 2 * (TP / 100 - FEE) + pnl / 2; sw = 3;
    note = `moitié vendue à +6 %, reste comme avant (${fin.toFixed(1)} %)`;
  }
  apres += n; swapsApres += sw;
  lignes.push(`| ${ts} | ${sym} | ${best} % | ${why} | ${pnl >= 0 ? "+" : ""}${pnl} | ${n >= 0 ? "+" : ""}${n.toFixed(0)} | ${note} |`);
}
const cout = (sw) => sw * SIZE * 0.005 * (sw === swapsApres ? 0.96 : 1); // 0,5 % de plus par échange (0,6 % réel contre 0,1 %)
console.log(lignes.join("\n"));
console.log({ avant, apres: Math.round(apres), swapsAvant, swapsApres, reelAvant: Math.round(avant - swapsAvant * SIZE * 0.005), reelApres: Math.round(apres - swapsApres * SIZE * 0.005 * 0.97) });
console.log("sans ACT :", Math.round(apres - 154 + -79));
