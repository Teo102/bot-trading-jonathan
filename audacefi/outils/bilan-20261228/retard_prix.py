import json,sys,os,bisect
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from trades import T,C,ts
M=[json.loads(l) for l in open('journal/marche.jsonl')]; X=[ts(m['ts']) for m in M]
def mk(mint,t):
    # prix de marché interpolé entre les deux instantanés qui encadrent l'ordre
    i=bisect.bisect(X,t); 
    if i==0 or i>=len(X) or X[i]-X[i-1]>700: 
        j=i-1 if i and t-X[i-1]<120 else i if i<len(X) and X[i]-t<120 else None
        return M[j]['tokens'].get(mint,[0,None])[1] if j is not None else None
    a=M[i-1]['tokens'].get(mint);b=M[i]['tokens'].get(mint)
    if not a or not b: return None
    w=(t-X[i-1])/(X[i]-X[i-1]); return a[1]*(1-w)+b[1]*w
buy=sell=0;nb=ns=mis=0;L=[]
for t in C:
    if not '2026-12-21T10'<=t['ts']<'2026-12-26T10': continue
    p=mk(t['tokenMainnet'],ts(t['ts']))
    if not p: mis+=1;L.append(('?',t['side'],t['token']));continue
    if t['side']=='buy': g=t['amountIn']*(p/t['priceUsd']-1);buy+=g;nb+=1
    else: g=t['amountOut']*(1-p/t['priceUsd']);sell+=g;ns+=1
    L.append((t['ts'][5:16],t['side'],t['token'],round(g,1)))
print('S7 avantage dû au prix AudaceFI : achats %+.0f (n%d) ventes %+.0f (n%d) total %+.0f, sans prix %d'%(buy,nb,sell,ns,buy+sell,mis))
print(sorted([l for l in L if len(l)>3],key=lambda l:-abs(l[3]))[:12]); print([l for l in L if l[0]=='?'])
