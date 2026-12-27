# 1) 도로에 맞춰 깎고 돋운 땅 2) 방위별로 코스에 해가 드는 비율
import numpy as np,json
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter as gf, map_coordinates as mc
S='<작업 폴더>/';C='<저장소>/.assets-cache/canyon/sites/'
H=np.load('merged.npy');p=json.load(open(S+'lay/piF.json'));X,Z,Y=(np.array(p[k]) for k in('px','pz','py'));n=len(X)
raw=H.copy();CT=np.load('contact.npy');sl0=np.hypot(*np.gradient(gf(H,2)));rg=np.random.default_rng(5)
def noise(s):
    q=gf(rg.standard_normal((3600//4,3600//4)),s/4,mode='wrap');q/=q.std();from scipy.ndimage import zoom;return zoom(q,4,order=1)
N1,N2=noise(9),noise(40);rel=H-CT
def terr(h,st,ph,k):
    t=h/st+ph;f=np.floor(t);r=t-f;r=np.clip((r-.5)*k+.5,0,1);return (f+r-ph)*st
band=np.clip((rel+17+3*N2)/4,0,1)*np.clip((2.5-rel+N1)/2,0,1);w=band*np.clip((sl0-.28)/.2,0,1);T1=terr(H,2.1,N1*.22+N2*.5,3.2);H=H*(1-w)+T1*w;w2=.55*np.clip((-6-rel)/8,0,1)*np.clip((sl0-.22)/.15,0,1)*np.clip(N2*1.2+.2,0,1);H=H*(1-w2)+terr(H,1.3,N1*.35,2.4)*w2;H=H.astype(np.float32)
J,I=np.mgrid[0:3600,0:3600];wx=I-1750.;wz=J-2200.;T=cKDTree(np.c_[X,Z]);m=(wx>X.min()-90)&(wx<X.max()+90)&(wz>Z.min()-90)&(wz<Z.max()+90)
d,k=T.query(np.c_[wx[m],wz[m]],workers=-1,distance_upper_bound=90);ok=np.isfinite(d);jj=np.where(m);jj=(jj[0][ok],jj[1][ok]);d=d[ok];y=gf(Y,8,mode='wrap')[k[ok]] if False else Y[k[ok]]
e=np.maximum(0,d-15.);h=H[jj];lo=y-.12-.5*e;hi=y-.12+np.where(e<3,.35*e,np.where(e<9,1.05+3.2*(e-3),1e3));g=np.clip(np.where(e<6,raw[jj]*(1-e/6)+h*0+h*(e/6),h),lo,hi);g=np.where(d<13.2,y-.45,g);g=np.where((d>=13.2)&(d<15),y-.12,g);H[jj]=g
np.save('graded.npy',H);cut=raw[jj]-g;print('깎기 최대',cut[d<40].max().round(1),'돋우기 최대',(-cut[d<40]).max().round(1))
def shadow(az,el,step=2,reach=220):
    a=H[::step,::step];dx,dz=np.sin(np.radians(az)),np.cos(np.radians(az));t=np.tan(np.radians(el));s=np.full_like(a,-1e3);N=a.shape[0];jj,ii=np.mgrid[0:N,0:N].astype(np.float32);R=min(1500,reach/t);r=3.0
    while r<R:
        q=mc(a,[jj+dz*r/step,ii+dx*r/step],order=1,mode='nearest',prefilter=False)-r*t;np.maximum(s,q,out=s);r+=max(step,r*.03)
    return s
import sys
if __name__=='__main__' and len(sys.argv)>1:
    c=[(Z[::12]+2200)/2,(X[::12]+1750)/2]
    s=np.arange(n)[::12]*p['len']/n;zone=lambda a,b:(s>=a)&(s<b)
    for el in(45,12,8):
        for az in range(0,360,30):
            v=mc(shadow(az,el,4),[c[0]/2,c[1]/2],order=1);L=Y[::12]+.5>v;print(el,az,'전체 %.0f%% 직선 %.0f 협곡 %.0f 사막 %.0f'%(100*L.mean(),100*L[zone(0,620)].mean(),100*L[zone(700,1900)].mean(),100*L[zone(1950,3784)].mean()))
