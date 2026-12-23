import math,json,subprocess,re,os
S='<작업 폴더>/lv/'
def ll(px,py):
    x=2138+px/1024;y=1446+py/1024;return math.degrees(math.atan(math.sinh(math.pi*(1-2*y/4096)))),x/4096*360-180
def lv95(lat,lon):
    p=(lat*3600-169028.66)/10000;l=(lon*3600-26782.5)/10000
    return 2600072.37+211455.93*l-10938.51*l*p-0.36*l*p*p-44.54*l**3, 1200147.07+308807.95*p+3745.25*l*l+76.63*p*p-194.56*l*l*p+119.79*p**3
c=ll(1690,738);E,N=lv95(*c);print('중심',c,E,N)
json.dump(dict(E=E,N=N),open(S+'c.json','w'))
def items(col):
    u=f'https://data.geo.admin.ch/api/stac/v0.9/collections/{col}/items?bbox={c[1]-.125},{c[0]-.09},{c[1]+.125},{c[0]+.08}&limit=100';out={}
    while u:
        d=json.loads(subprocess.run(['curl','-s',u],capture_output=True,text=True).stdout)
        for f in d['features']:
            m=re.search(r'_(\d{4})_(\d+)-(\d+)',f['id'])
            if not m: continue
            k=(int(m[2]),int(m[3]))
            h=[a['href'] for a in f['assets'].values() if re.search(r'_2_2056(_5728)?\.tif$',a['href'])]
            if h and (k not in out or int(m[1])>out[k][0]): out[k]=(int(m[1]),h[0])
        n=[l['href'] for l in d['links'] if l['rel']=='next'];u=n[0] if n else None
    return out
from concurrent.futures import ThreadPoolExecutor
with ThreadPoolExecutor(2) as ex: A,B=ex.map(items,['ch.swisstopo.swissalti3d','ch.swisstopo.swissimage-dop10'])
L=[]
for t,D in (('h',A),('o',B)):
    os.makedirs(S+t,exist_ok=True)
    for (e,n),(y,u) in D.items():
        if abs(e+.5-E/1000)<9.6 and abs(n+.5-N/1000)<9.6: L.append(f'url="{u}"\noutput="{S}{t}/{e}_{n}.tif"')
open(S+'u.txt','w').write('\n'.join(L));print(len(A),len(B),len(L))
