# Rejeu des vrais trades sur prix 1 min : mêmes entrées, mêmes règles, contrôle toutes les 5, 2 ou 1 min.
import json,os,sys,bisect,statistics as st
B=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,B)
os.chdir('/Users/teobrondel/Bot Trading Jonathan/audacefi')
from trades import T
def rule(pos,p,h):
    pos['pk']=max(pos['pk'],p);g=p/pos['e']-1;b=pos['pk']/pos['e']-1;f=p/pos['pk']-1
    if g<=-.05: return 'stop',1
    if b>=.06 and f<=-.04: return 'suiveur',1
    if b>=.04 and g<=.003: return 'entrée',1
    if h>=12 and g<.02: return 'temps',1
    if not pos['tp'] and g>=.06: return 'tp',.5
    return None,0
def sim(o,step,off,H=13.5):
    f=f"{B}/min/{o['tok']}_{int(o['t0'])}.json"
    if not os.path.exists(f): return None
    d=json.load(open(f)); 
    if len(d)<50 or d[0][0]>o['t0']: return None
    X=[x[0]+60 for x in d];C=[x[4] for x in d]; px=lambda t:C[max(0,bisect.bisect_right(X,t)-1)]
    e=px(o['t0']);pos=dict(e=e,pk=e,tp=0);q=1;got=0;t=o['t0']+off
    while t<=min(o['t0']+H*3600,X[-1]):
        p=px(t);k,fr=rule(pos,p,(t-o['t0'])/3600)
        if fr==1: return got+q*p/e*.997-1-.003,k,p/e-1
        if fr: got+=.5*p/e*.997;q=.5;pos['tp']=1
        t+=step
    return got+q*px(t)/e*.997-1-.003,'reste',px(t)/e-1
if __name__=='__main__':
    n=0
    for step in(300,120,60):
        A=[]
        for off in range(60,step+1,60):
            r=[(o,sim(o,step,off)) for o in T]; A.append([(o,x) for o,x in r if x])
        F=[x for a in A for x in a]; n=len(A[0]); S=[x[1][2]*100 for x in F if x[1][1]=='stop']
        print(f"contrôle {step//60} min : n{n} net moyen {100*sum(x[1][0] for x in F)/len(F):+.2f}% | stops {len(S)/len(A):.1f} à {sum(S)/max(1,len(S)):.2f}% | sorties",{k:round(sum(x[1][1]==k for x in F)/len(A),1) for k in('stop','suiveur','entrée','temps','reste')}, 'par saison',{s:round(100*st.mean(x[1][0] for x in F if x[0]['s']==s),2) for s in(6,7,8) if any(x[0]['s']==s for x in F)})
