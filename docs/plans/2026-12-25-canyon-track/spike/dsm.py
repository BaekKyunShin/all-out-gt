import numpy as np,glob
from scipy.ndimage import map_coordinates as mc,median_filter as mf,label,maximum_filter as mx
from PIL import Image
O=(622022.373,4276633.252);P=np.concatenate([np.load(f'g{i}.npy') for i in range(6)]);P=P[(P[:,3]<3)];x=P[:,0]-O[0];y=O[1]-P[:,1];z=P[:,2]-1320
H=np.load('../sites/arches1m.npy')-1320;d=z-mc(H,[y+2200,x+1750],order=1,mode='nearest');ok=(z<190)&(d>-6);x,y,z,d,c=x[ok],y[ok],z[ok],d[ok],P[ok,3]
print('점',len(x),'지형 자료보다 3m 넘게 높은 점',int((d>3).sum()),'8m',int((d>8).sum()),'최대',d.max().round(1),'그중 땅 아님으로 분류',np.mean(c[d>8]==1).round(2))
# 0.5m 표면(점 가운데 가장 높은 것)
s=2;X0,Z0,W,D=-700,-1000,1200,1750;G=np.full((D*s,W*s),-1e3,np.float32);m=(x>X0)&(x<X0+W-1)&(y>Z0)&(y<Z0+D-1);np.maximum.at(G,(((y[m]-Z0)*s).astype(int),((x[m]-X0)*s).astype(int)),z[m]);np.save('dsm.npy',G)
L,n=label(mx(np.where(G>-900,G,-1e3)-mc(H,np.mgrid[0:D*s,0:W*s].reshape(2,-1)/s+np.array([[Z0+2200],[X0+1750]]),order=1).reshape(G.shape)>9,3));A=np.bincount(L.ravel())
for k in np.argsort(-A[1:])[:10]+1:
    j,i=np.where(L==k);t=G[j,i].max();print('덩어리',A[k]//4,'m2 자리 raster(%.0f,%.0f)'%(i.mean()/s+X0+1750,j.mean()/s+Z0+2200),'꼭대기 %.0f 지형자료 %.0f'%(t,H[int(j.mean()/s+Z0+2200)-6:int(j.mean()/s+Z0+2200)+7,int(i.mean()/s+X0+1750)-6:int(i.mean()/s+X0+1750)+7].max()))
