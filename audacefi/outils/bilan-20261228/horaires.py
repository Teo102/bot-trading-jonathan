import random,concurrent.futures as cf,bt as o
s=open('bt.py').read()
def r(a,b):
    global s
    assert s.count(a)==1,a; s=s.replace(a,b)
r("halt=3):","halt=3,win=None):"); r("if asleep or halted==d or len(pos)>=npos: continue","if asleep or halted==d or len(pos)>=npos or (win and not ((hod-win[0])%24<win[1])): continue")
import os; exec(compile(s.replace("os.path.abspath(__file__)","'%s/bt.py'"%os.getcwd()),'b5','exec'))
def job(a):
    w,fee,seed=a; t=[run(x,y,fee,win=w,rnd=random.Random(seed*7+k) if seed is not None else None) for k,(x,y) in enumerate(((0,B1),(B1,B2)))]
    return [stats(t[0][0]),stats(t[1][0]),stats(t[0][0]+t[1][0]),t[0][1],t[1][1],t]
if __name__=='__main__':
    print('contrôle',o.run(0,B2,.003)[0]==run(0,B2,.003)[0])
    with cf.ProcessPoolExecutor(5) as ex:
        W=[None,(12,6),(11,6),(13,6),(12,8),(10,8)]
        for w,a,b,c in zip(W,ex.map(job,[(w,.003,None) for w in W]),ex.map(job,[(w,.006,None) for w in W]),ex.map(job,[(w,.001,None) for w in W])):
            print(w,'dev %+.2f (n%d) val %+.2f (n%d) ens %+.2f t%+.1f n%d perf %+.1f/%+.1f | doublé %+.2f | 0,10%% %+.2f'%(a[0]['m'],a[0]['n'],a[1]['m'],a[1]['n'],a[2]['m'],a[2]['t'],a[2]['n'],a[3],a[4],b[2]['m'],c[2]['m']))
        a=job(((12,6),.003,None)); T=a[5][0][0]+a[5][1][0]; m=a[2]['m']; se=m/a[2]['t']; print('IC95 %+.2f %+.2f'%(m-1.96*se,m+1.96*se))
        B={}
        for x in T: B.setdefault(P[x[2]]['sym'],[]).append(x[3]*100)
        k=max(B,key=lambda q:sum(B[q])); z=[x for x in T if P[x[2]]['sym']!=k]; print('sans',k,'%+.2f'%stats(z)['m'])
        R=sorted(z[2]['m'] for z in ex.map(job,[((12,6),.003,i) for i in range(500)],chunksize=25)); print('hasard médiane %+.2f 95e %+.2f, centile %.1f'%(R[250],R[475],sum(x<m for x in R)/5))
        A=list(ex.map(job,[((h,6),.003,None) for h in range(24)])); print('fenêtres 6 h',{h:round(x[2]['m'],2) for h,x in enumerate(A)})
