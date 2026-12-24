import json,os,sys,random,statistics as st,math
S=os.path.dirname(os.path.abspath(__file__)); Q=900
SOL='So11111111111111111111111111111111111111112'
P=json.load(open(S+'/pools.json')); raw={}
for m in P:
    f=f'{S}/ohlc/{m}.json'
    if os.path.exists(f):
        d=json.load(open(f))
        if len(d)>200: raw[m]=d
T1=max(d[-1][0] for d in raw.values()); T0=min(d[0][0] for d in raw.values()); N=(T1-T0)//Q+1
C={};V={};FIRST={}
for m,d in raw.items():
    c=[None]*N; v=[0.0]*N; idx={(x[0]-T0)//Q:x for x in d}; last=None
    for i in range(N):
        x=idx.get(i)
        if x: last=x[4]; v[i]=x[5] or 0
        c[i]=last
    C[m]=c; V[m]=v; FIRST[m]=(d[0][0]-T0)//Q
def chg(m,i,k):
    c=C[m]
    return None if i-k<FIRST[m] or not c[i-k] else (c[i]/c[i-k]-1)*100
def ret(i,k): return chg(SOL,i,k)
B1,B2=int(N*.6),int(N*.8)
def run(a,b,fee,cand=None,minh1=2,minh6=0,minvol=25000,stop=.05,ts=.06,tr=.04,tp=.06,be=.04,bel=.003,tH=12,tG=.02,cool=96,npos=2,pct=.15,sleep=False,regime=None,mode='mom',delay=0,rnd=None,halt=3):
    cash=10000.;pos={};cd={};tr_=[];eq=[];day=None;hi=0;halted=None
    for i in range(a,b):
        t=T0+i*Q+Q; hod=(t%86400)/3600; asleep=sleep and (hod>=23.5 or hod<8.5)
        px=lambda m:C[m][i]
        val=cash+sum(p['q']*px(m) for m,p in pos.items()); eq.append(val)
        d=t//86400
        if d!=day: day=d;hi=val
        hi=max(hi,val)
        if halted!=d and val/hi-1<=-halt/100: halted=d
        def sell(m,f,why):
            nonlocal cash
            p=pos[m]; x=p['q']*f*px(m)*(1-fee); cash+=x; p['got']+=x
            if f<1: p['q']*=1-f; p['tp']=1
            else:
                tr_.append((p['i'],i,m,p['got']/p['cost']-1,why)); del pos[m]
                if why!='veille': cd[m]=i
        for m in list(pos):
            p=pos[m]; x=px(m); p['pk']=max(p['pk'],x); g=x/p['e']-1; best=p['pk']/p['e']-1; h=(i-p['i'])/4
            if asleep:
                if hod<23.8 and hod>=23.5: sell(m,1,'veille')
                continue
            if halted==d: sell(m,1,'halt')
            elif g<=-stop: sell(m,1,'stop')
            elif mode=='m24':
                if h>=24: sell(m,1,'temps')
            elif best>=ts and x/p['pk']-1<=-tr: sell(m,1,'suiveur')
            elif best>=be and g<=bel: sell(m,1,'entree')
            elif h>=tH and g<tG: sell(m,1,'temps')
            elif tp and not p['tp'] and g>=tp: sell(m,.5,'tp')
        if asleep or halted==d or len(pos)>=npos: continue
        if regime and (ret(i,regime) or -1)<=0: continue
        sig=[]; liquid=[]
        for m in C:
            if m==SOL or m in pos or i-cd.get(m,-9999)<=cool or not C[m][i] or i-96<FIRST[m]: continue
            vol=sum(V[m][i-3:i+1])
            if vol<minvol: continue
            h1=chg(m,i,4);h6=chg(m,i,24)
            if h1 is None or h6 is None or h1>100 or h6>200: continue
            liquid.append(m)
            if mode=='mom' and h1>=minh1 and h6>=minh6: sig.append((h1,m))
            elif mode=='m24' and (chg(m,i,96) or 0)>=5: sig.append((chg(m,i,96),m))
            elif mode=='rev' and h1<=-4 and (chg(m,i,96) or -1)>0: sig.append((-h1,m))
        sig.sort(reverse=True)
        if rnd is not None: sig=[(0,m) for m in rnd.sample(liquid,min(len(sig),len(liquid)))]
        for _,m in sig[:npos-len(pos)]:
            size=min(val*pct,cash-1); j=min(i+delay,b-1); e=C[m][j]
            pos[m]=dict(q=size*(1-fee)/e,e=e,pk=e,i=i,cost=size,got=0.,tp=0); cash-=size
    for m in list(pos): p=pos[m]; tr_.append((p['i'],b-1,m,(p['got']+p['q']*C[m][b-1]*(1-fee))/p['cost']-1,'fin'))
    pk=0;dd=0
    for e in eq: pk=max(pk,e);dd=min(dd,e/pk-1)
    return tr_,(eq[-1]/10000-1)*100,dd*100
def stats(tr):
    r=[x[3]*100 for x in tr]; n=len(r)
    if n<3: return dict(n=n,m=0,t=0,w=0)
    by={}
    for x in tr: by.setdefault((T0+x[0]*Q)//86400,[]).append(x[3]*100)
    m=sum(r)/n; se=math.sqrt(sum((sum(v)-m*len(v))**2 for v in by.values()))/n
    return dict(n=n,m=m,t=m/se if se else 0,w=100*sum(x>0 for x in r)/n)
VAR={'base':{},'sommeil':dict(sleep=True),'h1>=2,5':dict(minh1=2.5),'h1>=4':dict(minh1=4),'vol1h>=100k':dict(minvol=1e5),'sans TP':dict(tp=0),'suiveur 8/6':dict(ts=.08,tr=.06),'time-stop 24h':dict(tH=24),'SOL h6>0':dict(regime=24),'SOL 24h>0':dict(regime=96),'momentum 24h':dict(mode='m24',stop=.08),'retour moyenne':dict(mode='rev')}
