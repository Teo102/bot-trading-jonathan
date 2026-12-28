import json,re,datetime as D,collections as K
ts=lambda s:D.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
R=sorted([json.loads(l) for l in open('journal/trades.jsonl') if l.strip()],key=lambda t:t['ts'])
seen=set();C=[]
for t in R:
    if t['status']!='confirmed': continue
    k=t.get('signature') or t['intentId']
    if k in seen: continue
    seen.add(k);C.append(t)
LOG=[l.rstrip('\n') for l in open('journal/bot.log') if '[LIVE]' in l]
ent={};ex=[];g=[]
for l in LOG:
    t=l[:24]
    if m:=re.search(r'ENTRÉE (\S+) pour .*?1 h ([-\d.]+) %, 6 h ([-\d.]+) %, 5 min ([-\d.]+) %',l): ent.setdefault(m[1],[]).append((ts(t),*map(float,m.groups()[1:])))
    elif m:=re.search(r'SORTIE (\S+) : (.*)',l): ex.append((ts(t),m[1],m[2]))
    elif m:=re.search(r'garde (\S+) : ([-\d.]+) % depuis',l): g.append((ts(t),m[1],float(m[2])))
op={};T=[]
for t in C:
    m=t['tokenMainnet'];x=ts(t['ts'])
    if t['side']=='buy': op[m]=dict(tok=t['token'].strip(),t0=x,cost=t['amountIn'],q=t['amountOut'],got=0,qs=0,p=t['priceUsd'],why=[],px=[])
    elif m in op:
        o=op[m];o['got']+=t['amountOut'];o['qs']+=t['amountIn']
        w=[e for e in ex if e[1]==o['tok'] and -40<=x-e[0]<=200]; o['why'].append(w[-1][2] if w else '?');o['px'].append(t['priceUsd']/o['p']-1)
        if o['qs']>=o['q']*.995: o['t1']=x;T.append(o);del op[m]
def season(x):
    d=D.datetime.fromtimestamp(x,D.timezone.utc).isoformat()[:13]
    return 6 if d<'2026-12-20' else 7 if d<'2026-12-27' else 8
def kind(o):
    w=o['why'][-1]
    for k,s in(('stop de perte','stop'),('suiveur','suiveur'),("prix d'entrée",'entrée'),('temps','temps'),('veille','veille'),('arrêt du Mac','veille'),('fin de saison','fin'),('journalier','halte')):
        if k in w: return s
    return '?'
for o in T:
    o['s']=season(o['t0']);o['k']=kind(o);o['pnl']=o['got']-o['cost'];o['r']=o['got']/o['cost']-1
    v=[y for a,b,y in g if b==o['tok'] and o['t0']<=a<=o['t1']];o['mfe']=max(v+[x*100 for x in o['px']]);o['mae']=min(v+[x*100 for x in o['px']])
    e=[z for z in ent.get(o['tok'],[]) if abs(z[0]-o['t0'])<120];o['e']=e[0][1:] if e else (None,)*3
    o['h']=(o['t1']-o['t0'])/3600;o['tp']=len(o['px'])>1
if __name__=='__main__':
    for o in T: print(f"S{o['s']} {D.datetime.fromtimestamp(o['t0'],D.timezone.utc):%d/%m %H:%M} {o['tok']:10} {o['h']:5.1f}h h1/h6/m5 {o['e']} max {o['mfe']:+5.1f} min {o['mae']:+5.1f} sortie {o['px'][-1]*100:+5.1f} {'TP ' if o['tp'] else '   '}{o['k']:8} {o['pnl']:+7.1f} ({o['r']*100:+.1f}%)")
    print('ouverts',[o['tok'] for o in op.values()])
    for s in(6,7,8):
        z=[o for o in T if o['s']==s]; 
        if not z: continue
        w=[o for o in z if o['pnl']>0];vol=sum(o['cost']+o['got'] for o in z)
        print(f"S{s} n{len(z)} gagnants {len(w)} pnl {sum(o['pnl'] for o in z):+.0f} à 0,30 {sum(o['pnl'] for o in z)-vol*.002:+.0f}")
    def grp(f,z=T):
        G=K.defaultdict(list)
        for o in z: G[f(o)].append(o)
        for k,v in sorted(G.items(),key=lambda q:str(q[0])): print('  ',k,f"n{len(v)} pnl {sum(o['pnl'] for o in v):+.0f} moy {sum(o['r'] for o in v)/len(v)*100:+.2f}% sortie moy {sum(o['px'][-1] for o in v)/len(v)*100:+.2f}%")
    print('par sortie');grp(lambda o:o['k']);print('par sortie S7');grp(lambda o:o['k'],[o for o in T if o['s']==7])
    print('par jeton');grp(lambda o:o['tok']);print('par heure UTC');grp(lambda o:int((o['t0']%86400)//21600)*6)
    print('m5>1');grp(lambda o:None if o['e'][2] is None else o['e'][2]>1);print('h1');grp(lambda o:None if o['e'][0] is None else ('2-2,5' if o['e'][0]<2.5 else '2,5-5' if o['e'][0]<5 else '5+'))
