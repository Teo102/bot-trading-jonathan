import json,collections as K,statistics as st,datetime as D
ts=lambda s:D.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
M=[json.loads(l) for l in open('journal/marche.jsonl')]
def cand(a):
    s,p,l,v,m5,h1,h6=a
    return None not in(m5,h1,h6) and l>=1e6 and v>=25000 and 2<=h1<=100 and 0<=h6<=200 and m5>=-1
P=[json.loads(l) for l in open('journal/prix-audacefi.jsonl')];PX={}
for r in P:
    for m,(a,b) in r['prices'].items(): PX.setdefault(m,[]).append((ts(r['snapTs']),a,b))
S={m['ts']:m for m in M};G=K.defaultdict(list);last={};F=[]
for r in P:
    s=S.get(r['snapTs'])
    if not s: continue
    t=ts(r['snapTs'])
    for m,(a,b) in r['prices'].items():
        if not b or m not in s['tokens'] or not cand(s['tokens'][m]) or t-last.get(m,0)<3600: continue
        last[m]=t;g=(b/a-1)*100;n=[x for x in PX[m] if 200<=x[0]-t<=400];h=s['tokens'][m][5];z=[x for x in PX[m] if 3300<=x[0]-t<=3900]
        faux=bool(n) and (n[0][2]/b-1)*100<=-h/2
        F.append((s['tokens'][m][0],g,faux))
        if z: G['c >2' if g>2 else 'b 1-2' if g>1 else 'a <1'].append(((z[0][1]/a-1)*100,(z[0][2]/b-1)*100))
for k,v in sorted(G.items()): print('écart',k,'n',len(v),'1 h après : AudaceFI %+.2f%% | marché %+.2f%%'%(st.mean(x[0] for x in v),st.mean(x[1] for x in v)))
for s in(1,1.5,2,3):
    print('filtre écart >',s,': écartés',sum(x[1]>s for x in F),'dont faux',sum(x[1]>s and x[2] for x in F),'| faux non vus',sum(x[1]<=s and x[2] for x in F),'| sur',len(F),K.Counter(x[0] for x in F if x[1]>s and not x[2]))
print([(m['ts'][11:16],a[1],a[5]) for m in M if '2026-12-25T14:50'<=m['ts'][:16]<='2026-12-25T15:30' for a in m['tokens'].values() if a[0]=='BP'])
