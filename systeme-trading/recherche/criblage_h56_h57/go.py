from bt import *
import concurrent.futures as cf
print('jetons',len(C),'jours %.1f'%(N/96),'dev/val/HE (jours) %.0f/%.0f/%.0f'%(B1/96,(B2-B1)/96,(N-B2)/96))
def line(name,kw):
    o=[]
    for a,b in((0,B1),(B1,B2)):
        for fee in(.003,):
            tr,p,dd=run(a,b,fee,**kw); s=stats(tr); o+=[f"{s['n']:4d} {s['m']:+.2f}% t{s['t']:+.1f} {s['w']:.0f}% perf{p:+.1f} dd{dd:.1f}"]
    tot=[]
    for fee in(.001,.003,.006):
        tr=sum((run(a,b,fee,**kw)[0] for a,b in((0,B1),(B1,B2))),[]); tot.append(f"{stats(tr)['m']:+.2f}")
    return f"{name:14} DEV {o[0]} | VAL {o[1]} | ens. 0,1/0,3/0,6: {' / '.join(tot)}"
def rnd(seed):
    tr=sum((run(a,b,.003,rnd=random.Random(seed*7+k))[0] for k,(a,b) in enumerate(((0,B1),(B1,B2)))),[]); return stats(tr)['m']
if __name__=='__main__':
    with cf.ProcessPoolExecutor(4) as ex:
        fs=[ex.submit(line,n,k) for n,k in VAR.items()]+[ex.submit(line,'base, +15 min',dict(delay=1))]
        R=list(ex.map(rnd,range(int(sys.argv[1]))))
        for f in fs: print(f.result())
    R.sort(); print('hasard net moyen/trade 0,30 %%: médiane %.2f, 5e %.2f, 95e centile %.2f, max %.2f (n=%d)'%(R[len(R)//2],R[len(R)//20],R[-len(R)//20],R[-1],len(R)))
