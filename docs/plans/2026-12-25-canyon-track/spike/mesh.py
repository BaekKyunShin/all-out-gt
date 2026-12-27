# 땅과 절벽을 한 메시로: 1m 부피에서 등위면을 뽑아(수직 벽에도 1m마다 꼭짓점) 줄인다. 벽 발치 얇은 층은 실제 턱처럼 들쭉날쭉하게 민다.
import numpy as np,sys,time
from skimage.measure import marching_cubes
from scipy.ndimage import gaussian_filter as gf, map_coordinates as mc, minimum_filter as mn, maximum_filter as mx
import fast_simplification as fs
H=np.load('graded.npy');x0,x1,z0,z1=-700,1100,-1000,1000;B=100;V=[];F=[];o=0;t=time.time()
for zz in range(z0,z1,B):
    for xx in range(x0,x1,B):
        h=H[zz+2200:zz+2200+B+1,xx+1750:xx+1750+B+1];lo=np.floor(h.min())-1;hi=np.ceil(h.max())+1;y=np.arange(lo,hi+1)
        f=h[None]-y[:,None,None]
        v,q,_,_=marching_cubes(np.clip(f,-60,60),0.0)
        v=np.c_[v[:,2]+xx,v[:,0]+lo,v[:,1]+zz];V.append(v.astype(np.float32));F.append(q+o);o+=len(v)
V=np.concatenate(V);F=np.concatenate(F);print('원본',len(V),len(F),round(time.time()-t,1))
# 겹친 꼭짓점 합치기
k=np.round(V*64).astype(np.int64);key=(k[:,0]+(1<<17))*(1<<40)+(k[:,1]+(1<<15))*(1<<20)+(k[:,2]+(1<<17));_,i,inv=np.unique(key,return_index=True,return_inverse=True);V=V[i];F=inv[F];F=F[(F[:,0]!=F[:,1])&(F[:,1]!=F[:,2])&(F[:,0]!=F[:,2])]
# 벽 바깥 방향(부드러운 기울기)과 층의 턱
gz,gx=np.gradient(gf(H,2.0));c=[V[:,2]+2200,V[:,0]+1750];sx,sz=mc(gx,c,order=1),mc(gz,c,order=1);sl=np.hypot(sx,sz);w=np.clip((sl-1.0)/1.2,0,1);ux,uz=-sx/np.maximum(sl,1e-3),-sz/np.maximum(sl,1e-3)
r=np.random.default_rng(3);tab=gf(r.standard_normal((512,64)),(1.1,3),mode='wrap');tab/=tab.std();u=(V[:,0]*.8+V[:,2]*.6)
led=mc(tab,[(V[:,1]*1.0+300)%512,(u/14)%64],order=1,mode='wrap');b=V[:,1]-mc(np.load('contact.npy'),c,order=1);low=np.clip((b+18)/4,0,1)*np.clip((2-b)/3,0,1)
V[:,0]+=ux*w*led*(.16+.5*low);V[:,2]+=uz*w*led*(.16+.5*low)
T=int(sys.argv[1]) if len(sys.argv)>1 else 1500000
V2,F2=fs.simplify(V.astype(np.float32),F.astype(np.int32),target_count=T,agg=4);print('줄임',len(V2),len(F2),round(time.time()-t,1));np.savez('mesh.npz',v=V2,f=F2)
