import numpy as np,json
from PIL import Image
from scipy.ndimage import gaussian_filter as gf, map_coordinates as mc, label, binary_dilation as dil, zoom
from scipy.spatial import cKDTree
O='<작업 폴더>/game/public/assets/canyon/';H=np.load('graded.npy');W=np.array([.2126,.7152,.0722],np.float32)
lin=lambda a:np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4);srgb=lambda a:np.where(a<=.0031308,a*12.92,1.055*np.maximum(a,1e-6)**(1/2.4)-.055)
a=lin(np.asarray(Image.open('naip.png')).astype(np.float32)/255).astype(np.float32);L=a@W;raw=np.load('<저장소>/.assets-cache/canyon/sites/arches1m.npy').astype(np.float32)-1320
# 촬영 때 해: 그늘 셈과 밝기가 가장 잘 맞는 자리(8m 칸)
def lit(az,el,st):
    h=raw[::st,::st];z=np.arange(1200,3200,st)/st;x=np.arange(1050,2850,st)/st;jj,ii=np.meshgrid(z,x,indexing='ij');dx,dz=np.sin(np.radians(az)),np.cos(np.radians(az));t=np.tan(np.radians(el));y=mc(h,[jj,ii],order=1);s=np.full(jj.shape,-1e3);r=st*1.2
    while r<260/t:np.maximum(s,mc(h,[jj+dz*r/st,ii+dx*r/st],order=1,mode='nearest')-r*t,out=s);r+=st
    return y>s-.5
l8=L.reshape(500,8,450,8).mean((1,3))[::2,::2];best=max(((np.corrcoef(lit(az,el,8).ravel(),np.log(l8.ravel()+.01))[0,1],az,el) for az in range(10,90,10) for el in(30,38,46,54)));print('촬영 때 해',best)
m=lit(best[1],best[2],1);m=zoom(m.astype(np.float32),2,order=1)>.5
dark=~m|(gf(L,6)<.45*np.median(L));dark=dil(dark,iterations=5)
def fill(c,bad,s):
    w=(~bad).astype(np.float32)+1e-5;n=gf(w,s);return np.stack([gf(c[...,i]*w,s)/n for i in range(3)],-1)
# 덤불: 둘레보다 어두운 점
loc=gf(np.where(dark,np.median(L),L),10);sh=(L<.70*loc)&~dark;lab,n=label(sh);ar=np.bincount(lab.ravel());ys,xs=np.indices(L.shape,dtype=np.float32);cx=np.bincount(lab.ravel(),xs.ravel())/np.maximum(ar,1);cy=np.bincount(lab.ravel(),ys.ravel())/np.maximum(ar,1);k=np.where((ar>=3)&(ar<220))[0];k=k[k>0]
P=np.c_[cx[k]*.5-700,cy[k]*.5-1000,np.sqrt(ar[k]*.25/np.pi)];sm=mc(np.hypot(*np.gradient(gf(H,1.5))),[P[:,1]+2200,P[:,0]+1750],order=1);p=json.load(open('../lay/piF.json'));d,_=cKDTree(np.c_[p['px'],p['pz']]).query(P[:,:2]);P=P[(d>15.5)&(sm<.9)];print('덤불',n,len(P),'크기',np.percentile(P[:,2],[10,50,90,99]).round(2))
Y=mc(H,[P[:,1]+2200,P[:,0]+1750],order=1);np.c_[P[:,0],Y,P[:,1],P[:,2]].astype('<f4').tofile(O+'bushes.bin')
rb=gf(a[...,0],1)/gf(a[...,2],1);road=dil((rb<1.22*1.0)&(gf(a,(1,1,0)).std(-1)/L.clip(.01)<.13)&(np.hypot(*np.gradient(zoom(gf(H,3)[1200:3200,1050:2850],2,order=1)))<.12),iterations=3);print('길',road.mean());bad=road|dark|dil(sh,iterations=1);b1=fill(a,bad,3);b2=fill(a,bad,24);b3=fill(a,bad,90);w=lambda s:np.clip(gf((~bad).astype(np.float32),s)*6,0,1)[...,None];base=b3*(1-w(24))+(b2*(1-w(3))+b1*w(3))*w(24);g=np.where(bad[...,None],base,a);med=np.median(g[~bad],0);print('흙 중앙값(선형)',med)
tgt=np.array([.43,.215,.125]);q=np.log(np.maximum(g,.01)/med);ql=q@W;q=ql[...,None]*.9+(q-ql[...,None])*1.5;g=np.clip(tgt*np.exp(q),0,1);Image.fromarray((srgb(g)*255).astype(np.uint8)).save(O+'ground.jpg',quality=93);t=Image.open(O+'ground.jpg');t.thumbnail((900,1000));t.save('ground_s.jpg')
