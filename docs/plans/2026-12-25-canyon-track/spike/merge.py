import numpy as np
from scipy.ndimage import label,maximum_filter as mx,grey_closing as gc,gaussian_filter as gf,median_filter as mf,uniform_filter as uf,minimum_filter as mn
R='<저장소>/.assets-cache/canyon/';H=(np.load(R+'sites/arches1m.npy')-1320).astype(np.float32);G=np.load(R+'lidar/dsm.npy');D,W=G.shape;g=G.reshape(D//2,2,W//2,2).max((1,3));z0,x0=1200,1050;h=H[z0:z0+D//2,x0:x0+W//2]
has=g>-900;tall=has&(g-h>1.5);L,n=label(mx(tall,3));mxd=np.zeros(n+1);np.maximum.at(mxd,L.ravel(),np.where(has,g-h,0).ravel());rock=(mxd>8)[L]&(L>0);sl=np.hypot(*np.gradient(gf(h,1)));steep=mx(sl>1.3,5);use=rock|steep;print('바위로 되살린 칸',int(rock.sum()),'가파른 칸',int(steep.sum()))
s=np.where(has,g,-1e3);c=gc(s,3);c=np.where(c<-900,gc(s,5),c);c=np.where(c<-900,h,c)
# 새·잡음 점: 둘레 5칸 가운데값보다 12m 넘게 솟은 외톨이
o=(c-mf(c,5))>12;c=np.where(o,mf(c,5),c)
w=gf(use.astype(np.float32),.8);out=H.copy();q=np.where(use,np.maximum(c,h-3),h);out[z0:z0+D//2,x0:x0+W//2]=h*(1-w)+q*w;np.save('merged.npy',out);d=(out-H);print('가장 많이 되살아난 높이 %.0f m'%d.max(),'3m 넘게 달라진 넓이',int((abs(d)>3).sum()),'m2')
# 층의 경계면: 높이 30m 넘는 벽 바로 아래의 높이를 평면에 맞춘다
a=out[1200:3000,1050:2250];sl=np.hypot(*np.gradient(gf(a,1)));wall=sl>2.2;rise=mx(a,25)-a;foot=wall&(rise>28)&(mn(a,9)>a-9)&(mn(sl,9)<.9);j,i=np.where(foot);X=i-700.;Z=j-1000.;Y=a[foot];k=np.ones(len(X),bool)
for _ in range(25):
    A=np.c_[X[k],Z[k],np.ones(k.sum())];p,*_=np.linalg.lstsq(A,Y[k],rcond=None);r=Y-np.c_[X,Z,np.ones(len(X))]@p;k=abs(r)<max(6,1.6*np.median(abs(r)))
print('경계면 x%.4f z%.4f 높이%.1f'%tuple(p),'점',len(X),'맞는 몫 %.2f'%k.mean(),'남은 차 %.1f m'%np.std(r[k]))
wy=gf(foot*Y0 if False else np.where(foot,a,0).astype(np.float64),45);wn=gf(foot.astype(np.float64),45);J,I=np.mgrid[0:3600,0:3600];pl=(I-1750.)*p[0]+(J-2200.)*p[1]+p[2];ct=pl.copy();q=wy/np.maximum(wn,1e-9);t=np.clip(wn/2e-3,0,1);ct[1200:3000,1050:2250]=q*t+pl[1200:3000,1050:2250]*(1-t);ct=gf(ct,20);np.save('contact.npy',ct.astype(np.float32));print('경계면 높이 범위',ct[1300:2900,1300:1900].min().round(),ct[1300:2900,1300:1900].max().round())
