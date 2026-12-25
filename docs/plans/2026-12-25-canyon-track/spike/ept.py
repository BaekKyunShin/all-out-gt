# USGS 공개 점 구름(EPT)에서 네모 하나를 받아 UTM 12N 좌표로 저장. 사용: 이름 E0 N0 E1 N1
import sys,json,io,time,urllib.request,numpy as np,laspy
from concurrent.futures import ThreadPoolExecutor
from pyproj import Transformer
R='https://s3-us-west-2.amazonaws.com/usgs-lidar-public/UT_FlamingGorge_5_2020/'
def get(p):
    for i in range(4):
        try:return urllib.request.urlopen(urllib.request.Request(R+p,headers={'User-Agent':'generic-client'}),timeout=60).read()
        except Exception as e:
            err=e;time.sleep(1)
    raise err
name,e0,n0,e1,n1=sys.argv[1],*map(float,sys.argv[2:6])
E=json.loads(get('ept.json'));b=E['bounds'];T=Transformer.from_crs(26912,3857,always_xy=True);xs,ys=T.transform([e0,e1,e0,e1],[n0,n0,n1,n1]);q=(min(xs),min(ys),max(xs),max(ys))
print('span',E.get('span'),'points',E['points'],'srs',E['srs'].get('horizontal'),[d['name'] for d in E['schema']])
H={}
def hit(k):
    d,x,y,z=map(int,k.split('-'));s=(b[3]-b[0])/2**d;X=b[0]+x*s;Y=b[1]+y*s;return X<q[2] and X+s>q[0] and Y<q[3] and Y+s>q[1]
todo=['0-0-0-0']
while todo:
    with ThreadPoolExecutor(16) as p:R2=list(p.map(lambda k:json.loads(get(f'ept-hierarchy/{k}.json')),todo))
    todo=[]
    for r in R2:
        for k,c in r.items():
            if not hit(k):continue
            if c==-1:todo.append(k)
            else:H[k]=c
print('nodes',len(H),'pts',sum(H.values()));B=Transformer.from_crs(3857,26912,always_xy=True)
def node(k):
    l=laspy.read(io.BytesIO(get(f'ept-data/{k}.laz')));x,y,z=np.asarray(l.x),np.asarray(l.y),np.asarray(l.z);m=(x>=q[0])&(x<=q[2])&(y>=q[1])&(y<=q[3])
    if not m.any():return None
    X,Y=B.transform(x[m],y[m]);return np.stack([X,Y,z[m],np.asarray(l.classification)[m],np.asarray(l.intensity)[m],np.asarray(l.scan_angle if hasattr(l,'scan_angle') else l.scan_angle_rank)[m]],1)
t=time.time()
with ThreadPoolExecutor(40) as p:A=[a for a in p.map(node,[k for k in H if H[k]>0]) if a is not None]
A=np.concatenate(A);m=(A[:,0]>=e0)&(A[:,0]<=e1)&(A[:,1]>=n0)&(A[:,1]<=n1);A=A[m];np.save(name+'.npy',A.astype(np.float64));print(name,A.shape,'sec',round(time.time()-t),'z',A[:,2].min(),A[:,2].max(),'density/m2',round(len(A)/((e1-e0)*(n1-n0)),1),dict(zip(*np.unique(A[:,3],return_counts=True))))
