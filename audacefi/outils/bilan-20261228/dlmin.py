import sys,json,time,os,urllib.request
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from trades import T
O=os.path.dirname(os.path.abspath(__file__))+'/min/'
P=json.load(open(O+'../bt/pools.json')); by={v['sym']:v['pool'] for v in P.values()}
def get(u):
    for i in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'curl/8','Accept':'application/json'}),timeout=15))
        except urllib.error.HTTPError as e:
            if e.code==404: return None
            time.sleep(12*(i+1))
        except Exception: time.sleep(5)
R=[json.loads(l) for l in open('journal/trades.jsonl') if l.strip()]; mint={t['token'].strip():t['tokenMainnet'] for t in R if 'tokenMainnet' in t}
for o in T:
    f=O+f"{o['tok']}_{int(o['t0'])}.json"
    if os.path.exists(f): continue
    if o['tok'] not in by:
        j=get(f"https://api.geckoterminal.com/api/v2/networks/solana/tokens/{mint[o['tok']]}/pools?page=1"); time.sleep(3)
        by[o['tok']]=j['data'][0]['attributes']['address'] if j and j['data'] else None
    if not by[o['tok']]: print('pas de pool',o['tok']);continue
    end=int(o['t0'])+14*3600; j=get(f"https://api.geckoterminal.com/api/v2/networks/solana/pools/{by[o['tok']]}/ohlcv/minute?aggregate=1&limit=1000&before_timestamp={end}&token={mint[o['tok']]}")
    d=sorted(j['data']['attributes']['ohlcv_list']) if j else []
    json.dump(d,open(f,'w')); print(o['tok'],len(d),d and round((d[0][0]-o['t0'])/60),flush=True); time.sleep(3)
print('FINI')
