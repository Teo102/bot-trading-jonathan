import sys,time,random,json,math,urllib.request,concurrent.futures as cf
src=open('bt.py').read()
def rep(a,b):
    global src
    assert src.count(a)>=1,a; src=src.replace(a,b)
rep("halt=3):","halt=3,ad=None,FE=None,mult=1):\n    F0=fee")
rep("p=pos[m]; x=p['q']*f*px(m)*(1-fee)","p=pos[m]; x=p['q']*f*px(m)*(1-(FE[m]*mult if FE else F0))")
rep("p=pos[m]; x=px(m); p['pk']","p=pos[m]; stop_,k=p['s']; x=px(m); p['pk']")
rep("g<=-stop:","g<=-stop_:"); rep("best>=ts and x/p['pk']-1<=-tr","best>=ts*k and x/p['pk']-1<=-tr*k")
rep("best>=be and g<=bel","best>=be*k and g<=bel*k"); rep("g>=tp:","g>=tp*k:")
rep("size=min(val*pct,cash-1); j=min(i+delay,b-1); e=C[m][j]","size=min(val*pct,cash-1); j=min(i+delay,b-1); e=C[m][j]; fee=FE[m]*mult if FE else F0; s=sig12(m,i) if ad else stop")
rep("got=0.,tp=0)","got=0.,tp=0,s=(s,s/.05 if ad=='b' else 1))")
rep("(p['got']+p['q']*C[m][b-1]*(1-fee))","(p['got']+p['q']*C[m][b-1]*(1-(FE[m]*mult if FE else F0)))")
rep("if m==SOL or","if m==SOL or (FE and FE.get(m,9)>MAXF[0]) or")
def sig12(m,i):
    a=max(FIRST[m]+4,i-672); r=[C[m][j]/C[m][j-4]-1 for j in range(i,a,-4)]
    if len(r)<24: return .05
    u=sum(r)/len(r); return min(.12,max(.02,math.sqrt(sum((x-u)**2 for x in r)/(len(r)-1)*12)))
MAXF=[9]
import bt as orig
exec(compile(src.replace("os.path.abspath(__file__)","'%s/bt.py'"%__import__('os').getcwd()),'bt34','exec'))
def quote(m):
    U='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    def q(a,b,n):
        r=urllib.request.Request(f'https://lite-api.jup.ag/swap/v1/quote?inputMint={a}&outputMint={b}&amount={n}&slippageBps=100',headers={'User-Agent':'curl/8'})
        time.sleep(1.3); return json.load(urllib.request.urlopen(r,timeout=10))['outAmount']
    return 1-math.sqrt(int(q(m,U,q(U,m,1500000000)))/1.5e9)
K=dict(WBTC=.004,cbBTC=.008,ZEC=.023,TRUMP=.075,RAY=.098,BP=.209,USELESS=.217,Fartcoin=.222,BOME=.265,CARDS=.299,DBR=.357,BIRB=.364,jellyjelly=.370,neet=.490,GRIFFAIN=.507,KMNO=.659)
def job(a):
    name,kw,FEs,mx,seed=a; MAXF[0]=mx; o=[]
    for mult in((1,2) if seed is None else (1,)):
        for n,(x,y) in enumerate(((0,B1),(B1,B2))):
            r=run(x,y,.003*mult,FE=FEs,mult=mult,rnd=random.Random(seed*7+n) if seed is not None else None,**kw); o.append(r)
    if seed is not None: return name,stats(o[0][0]+o[1][0])['m']
    f=lambda r:"n%d %+.2f%% t%+.1f perf %+.1f dd %.1f"%(lambda s:(s['n'],s['m'],s['t'],r[1],r[2]))(stats(r[0]))
    return name,f"DEV {f(o[0])} | VAL {f(o[1])} | ens. {stats(o[0][0]+o[1][0])['m']:+.2f} | doublé {stats(o[2][0]+o[3][0])['m']:+.2f} | jetons {len({t[2] for t in o[0][0]+o[1][0]})}"
if __name__=='__main__':
    FE={}
    if sys.argv[1]=='q':
        for m in C:
            if m==SOL: continue
            y=P[m]['sym']; FE[m]=K[y]/100 if y in K else quote(m)
            if y not in K: print(y,'%.3f %%'%(FE[m]*100))
        json.dump(FE,open('fe.json','w'))
    FE=json.load(open('fe.json'))
    t=time.time(); a=orig.run(0,B2,.003); b=run(0,B2,.003); print('contrôle moteur identique sans option:',a[0]==b[0],a[1]==b[1],'%.1fs'%(time.time()-t))
    V=[('base',{},None,9),('P3a',dict(ad='a'),None,9),('P3b',dict(ad='b'),None,9),('P4a',{},FE,9),('P4b',{},FE,.0035)]
    with cf.ProcessPoolExecutor(5) as ex:
        A=[ex.submit(job,(n,k,f,x,None)) for n,k,f,x in V]
        R=[ex.submit(job,(n,k,f,x,s)) for n,k,f,x in V for s in range(int(sys.argv[2]))]
        for z in A: print(*z.result())
        D={}
        for z in R: n,m=z.result(); D.setdefault(n,[]).append(m)
    for n,r in D.items(): r.sort(); print('hasard',n,'médiane %.2f 95e %.2f'%(r[len(r)//2],r[int(len(r)*.95)]))
    print('%.0fs'%(time.time()-t))
