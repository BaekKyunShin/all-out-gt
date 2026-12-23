import sys,json;S='<작업 폴더>/';sys.path.insert(0,S+'pylib')
import numpy as np,tifffile
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
Image.MAX_IMAGE_PIXELS=None
m=json.load(open(S+'lv/m.json'));E,N=m['E'],m['N'];t=json.load(open(S+'lay/final.json'))
X0,Z0,NX,NZ=-300,-400,1560,820
# 큰 판(5×4km, 1m): 땅(2m 원본 확대)·표면(0.5m → 1m 최대)
def big(e,n):
    h=tifffile.imread(S+f'lv/h/{e}_{n}.tif').astype(np.float32);s=tifffile.imread(S+f'nr/raw/s_{e}_{n}.tif').astype(np.float32)
    return e,n,np.repeat(np.repeat(h,2,0),2,1),s.reshape(1000,2,1000,2).max((1,3))
es,ns=range(2645,2650),range(1163,1167);G=np.zeros((4000,5000),np.float32);D=np.zeros_like(G)
with ThreadPoolExecutor(8) as ex:
    for e,n,h,s in ex.map(lambda a:big(*a),[(e,n) for e in es for n in ns]):
        y=(1166-n)*1000;x=(e-2645)*1000;G[y:y+1000,x:x+1000]=h;D[y:y+1000,x:x+1000]=s
C=np.clip(D-nd.gaussian_filter(G,1),0,45);ox,oz=2645000-E,N-1167000   # 격자 (0,0)의 세계 좌표
# 나무 꼭대기: 부드럽게 한 뒤 반경 안 최대. 지붕은 표면이 매끈해 거른다
cs=nd.gaussian_filter(C,.9);rough=np.sqrt(nd.uniform_filter(nd.laplace(C)**2,7));pk=(cs==nd.maximum_filter(cs,5))&(C>3.5)&(rough>1.6)
j,i=np.nonzero(pk);tx,tz,th=i+.5+ox,j+.5+oz,C[j,i];P=np.c_[t['px'],t['pz']];kd=cKDTree(P);d,_=kd.query(np.c_[tx,tz]);k=d>19
print('나무',k.sum(),'키 중앙',np.median(th[k]),'600m 안',(k&(d<600)).sum())
np.c_[tx,tz,th][k].astype('<f4').tofile(S+'nr/trees.f32')
# 가까운 땅 1m: 0.5m 원본 평균 → 도로에 맞춰 깎고 돋우기
def near(p,ch,q):
    # q = 1m당 칸 수로 자른 뒤 합치기
    W=np.zeros((2000*q,3000*q)+((3,) if ch==3 else ()),np.uint8 if ch==3 else np.float32)
    for e in (2646,2647,2648):
        for n in (1164,1165):
            a=tifffile.imread(S+f'nr/raw/{p}_{e}_{n}.tif');a=a[...,:3] if ch==3 else a
            a=np.asarray(Image.fromarray(a).resize((4000,4000),Image.LANCZOS)) if ch==3 else a.reshape(1000,2,1000,2).mean((1,3));W[(1165-n)*1000*q:(1166-n)*1000*q,(e-2646)*1000*q:(e-2645)*1000*q]=a
    x0=round((X0+E-2646000)*q);z0=round((Z0-N+1166000)*q);return W[z0:z0+NZ*q,x0:x0+NX*q]
with ThreadPoolExecutor(2) as ex: a=ex.submit(near,'h',1,1);b=ex.submit(near,'o',3,4);T,O=a.result(),b.result()
Image.fromarray(O).save(S+'nr/near.jpg',quality=88)
gx,gz=np.meshgrid(X0+.5+np.arange(NX),Z0+.5+np.arange(NZ));Q=np.c_[gx.ravel(),gz.ravel()];n=len(P);py,lx,lz,wl,wr=(np.array(t[k]) for k in('py','lx','lz','wl','wr'))
lo=np.full(len(Q),-1e9);hi=np.full(len(Q),1e9);bd=np.full(len(Q),1e9);by=np.zeros(len(Q));bi=np.zeros(len(Q),int);K=16
def ch(c):
    a=np.arange(c*n//K,(c+1)*n//K);dd,ii=cKDTree(P[a]).query(Q);ii=a[ii];lat=(Q[:,0]-P[ii,0])*lx[ii]+(Q[:,1]-P[ii,1])*lz[ii];return dd-np.where(lat>0,wl[ii],wr[ii]),ii
with ThreadPoolExecutor(8) as ex:
    for dd,ii in ex.map(ch,range(K)):
        o=np.maximum(dd-.6,0);lo=np.maximum(lo,py[ii]-.12-o*.6);hi=np.minimum(hi,py[ii]-.12+np.where(o<5,o*.55,2.75+(o-5)*1.7));c=dd<bd;bd[c]=dd[c];bi[c]=ii[c]
T=T.ravel();Hn=np.clip(T,np.minimum(lo,hi),hi);r=bd<.6;Hn[r]=py[bi[r]]-.12
cut=np.clip((T-Hn)/2.5,0,1);fill=np.clip((Hn-T)/2.5,0,1);Hn=Hn.reshape(NZ,NX);bd=bd.reshape(NZ,NX);out=bd>3;Hn=np.where(out,nd.gaussian_filter(Hn,.8),Hn)
gy,gxx=np.gradient(Hn);sl=np.hypot(gy,gxx)
ow=O.reshape(NZ,4,NX,4,3).mean((1,3));CH=nd.map_coordinates(C,[gz-oz-.5,gx-ox-.5],order=1);forest=np.clip(nd.gaussian_filter((CH>4).astype(float),2.5)*1.6,0,1)
rock=np.clip((sl-.85)*4,0,1);grav=np.clip(1-bd/1.6,0,1)
Image.fromarray((np.dstack([nd.gaussian_filter(rock,1),forest,grav,np.clip(np.maximum(cut,fill).reshape(NZ,NX),0,1)])*255).astype(np.uint8)).save(S+'nr/splat.png')
Hn.astype('<f4').tofile(S+'nr/near.f32');print('절토 최대 %.1f 성토 최대 %.1f'%((T-Hn.ravel()).max(),(Hn.ravel()-T).max()))
# 중간(4m)·먼(16m) 땅
H=np.load(S+'lv/H4.npy');Oa=np.load(S+'lv/O4.npy');H[:H.shape[0]//4*4,:H.shape[1]//4*4].reshape(H.shape[0]//4,4,H.shape[1]//4,4).mean((1,3))[:1187,:1187].astype('<f4').tofile(S+'nr/far.f32')
Image.fromarray(Oa[:4748,:4748]).resize((4096,4096),Image.LANCZOS).save(S+'nr/far.jpg',quality=88)
json.dump(dict(fx0=m['E0']-E,fz0=N-m['Ntop'],near=[X0,Z0,NX,NZ]),open(S+'nr/m.json','w'))
