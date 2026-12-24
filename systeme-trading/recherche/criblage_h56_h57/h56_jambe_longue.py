import csv,gzip,math,datetime as D,collections,random
B='STRAT-20261031-03/resultats/'
W=collections.defaultdict(list)
for f in('E01','E02'):
    for r in csv.DictReader(open(B+f+'_lignes.csv')):
        if r['sens']=='1': W[r['lundi']].append((r['symbole'],float(r['pnl_prix'])*6,float(r['financement'])*6,r['statut']))
wk=sorted(W); print('semaines',len(wk),wk[0],wk[-1],'lignes',sum(map(len,W.values())))
px={}
with gzip.open('STRAT-20261031-02/donnees/binance_BTCUSDT_spot4h.csv.gz','rt') as h:
    rd=csv.reader(h); hd=next(rd)
    for r in rd:
        t=r[0]; ts=int(float(t))/1000 if t.replace('.','').isdigit() else D.datetime.fromisoformat(t.replace('Z','+00:00')).replace(tzinfo=D.timezone.utc).timestamp()
        d=D.datetime.fromtimestamp(ts,D.timezone.utc)
        if d>D.datetime(2025,7,29,tzinfo=D.timezone.utc): break   # bloc réservé jamais lu
        if d.weekday()==0 and d.hour==0: px[d.date().isoformat()]=float(r[1])
btc=[]
for w in wk:
    n=(D.date.fromisoformat(w)+D.timedelta(7)).isoformat(); btc.append(px[n]/px[w]-1 if w in px and n in px else None)
print('BTC manquants',sum(x is None for x in btc))
def series(c,fund=False,drop=None):
    out=[];prev={}
    for i,w in enumerate(wk):
        L=[x for x in W[w] if x[0]!=drop]; names={x[0] for x in L}
        g=sum(x[1]+(x[2] if fund else 0) for x in L)/3
        turn=(len(names-set(prev))+len(set(prev)-names))/3
        out.append(g-turn*c); prev={x[0]:1 for x in L if x[3]=='semaine'}
    return out
def st(r):
    n=len(r);m=sum(r)/n;s=math.sqrt(sum((x-m)**2 for x in r)/(n-1)); e=1;pk=1;dd=0
    for x in r: e*=1+x;pk=max(pk,e);dd=min(dd,e/pk-1)
    return dict(comp=(e-1)*100,ann=(e**(52/n)-1)*100 if e>0 else -100,sh=m/s*math.sqrt(52),dd=dd*100,som=sum(r)*100)
cut=wk.index('2024-07-01'); f=lambda r:'  '.join(f"{k} {v:+.2f}" for k,v in st(r).items())
b=[x or 0 for x in btc]
for n,s in(('long net 0,10%',series(.001)),('long net 0,30%',series(.003)),('long perp fin. 0,10%',series(.001,True)),('BTC détention',b)):
    print(n);print('   DEV',f(s[:cut]));print('   VAL',f(s[cut:]));print('   ENS',f(s))
def yr(s): 
    o={}
    for y in('2021','2022','2023','2024','2025'):
        o[y]='%+.0f%%'%st([x for w,x in zip(wk,s) if w[:4]==y])['comp']
    return o
s=series(.001);s3=series(.003); print('par an long 0,10',yr(s));print('par an long 0,30',yr(s3));print('par an BTC',yr(b))
P=collections.Counter()
for w in wk:
    for x in W[w]: P[x[0]]+=x[1]/3
print('meilleurs jetons (somme, points)',[(k,round(v*100)) for k,v in P.most_common(5)],'total',round(sum(P.values())*100))
best=P.most_common(1)[0][0]
for c in(.001,.003): print('sans',best,c,f(series(c,drop=best)))
for y in('2021','2023'): print('hors',y,f([x for w,x in zip(wk,s) if w[:4]!=y]),'| BTC',f([x for w,x in zip(wk,b) if w[:4]!=y]))
m=sum(b)/len(b);ms=sum(s)/len(s);beta=sum((x-m)*(y-ms) for x,y in zip(b,s))/sum((x-m)**2 for x in b);al=ms-beta*m
res=[y-al-beta*x for x,y in zip(b,s)];se=math.sqrt(sum(x*x for x in res)/(len(b)-2)/len(b))
print('beta %.2f alpha/an %+.1f%% t %.2f'%(beta,al*5200,al/se))
# filtre simple « sinon USDC » : BTC > moyenne 20 semaines (connue avant la semaine)
pw=[px.get(w) for w in wk]; keys=sorted(px)
def on(w):
    k=[px[x] for x in keys if x<=w][-20:]; return len(k)==20 and k[-1]>sum(k)/20
z=[x if on(w) else 0 for w,x in zip(wk,s)]; zb=[x if on(w) else 0 for w,x in zip(wk,b)]
print('avec filtre BTC>MM20s: long',f(z),yr(z));print('   DEV',f(z[:cut]),'\n   VAL',f(z[cut:]));print('BTC même filtre',f(zb),yr(zb));print('   DEV',f(zb[:cut]),'\n   VAL',f(zb[cut:]))
