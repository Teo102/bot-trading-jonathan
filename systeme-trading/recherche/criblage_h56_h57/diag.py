from p34 import *
import p34
FE=json.load(open('fe.json')); FL={m:0.003 for m in FE}
def go(fe,mx,**k):
    p34.MAXF[0]=mx; return sum((run(a,b,.003,FE=fe,**k)[0] for a,b in((0,B1),(B1,B2))),[])
def rj(s):
    p34.MAXF[0]=.0035; return stats(sum((run(a,b,.003,FE=FE,rnd=random.Random(s*7+n))[0] for n,(a,b) in enumerate(((0,B1),(B1,B2)))),[]))['m']
if __name__=='__main__':
    t=go(FE,.0035); s=stats(t); se=s['m']/s['t'] if s['t'] else 0
    print('P4b n %d moyenne %+.3f%% IC95 [%+.2f ; %+.2f]'%(s['n'],s['m'],s['m']-1.96*abs(se),s['m']+1.96*abs(se)))
    print('avant coûts: base %+.2f  P4b %+.2f'%(stats(go({m:0 for m in FE},9))['m'],stats(go({m:(0 if FE[m]<=.0035 else 1) for m in FE},.5))['m']))
    print('P4b au coût uniforme 0,30: %+.2f'%stats(go({m:(.003 if FE[m]<=.0035 else 1) for m in FE},.5))['m'])
    print('P4b achat 15 min plus tard: %+.2f'%stats(go(FE,.0035,delay=1))['m'])
    for x in(.0025,.003,.0036,.004,.005): z=go(FE,x); print('seuil %.2f%%: n %d %+.2f'%(x*100,len(z),stats(z)['m']))
    B={}
    for x in t: B.setdefault(P[x[2]]['sym'],[]).append(x[3]*100)
    for k,v in sorted(B.items(),key=lambda q:-sum(q[1])): print('  %-9s n%3d somme %+.1f'%(k,len(v),sum(v)))
    b=max(B,key=lambda k:sum(B[k])); print('sans',b,'%+.2f'%stats(go({m:(1 if P[m]['sym']==b else f) for m,f in FE.items()},.0035))['m'])
    with cf.ProcessPoolExecutor(5) as ex: r=sorted(ex.map(rj,range(1000),chunksize=50))
    print('centile hasard %.1f (95e = %+.2f)'%(sum(x<s['m'] for x in r)/10,r[950]))
