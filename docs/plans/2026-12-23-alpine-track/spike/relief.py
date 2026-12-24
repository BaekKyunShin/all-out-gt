import sys,json,time;S='<작업 폴더>/';sys.path.insert(0,S+'pylib')
import numpy as np,tifffile,glob
from scipy import ndimage as nd
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
t0=time.time();m=json.load(open(S+'lv/m.json'));E,N=m['E'],m['N']
H4=np.load(S+'lv/H4.npy')[:4748,:4748];O4=np.load(S+'lv/O4.npy')[:4748,:4748]
# 가까운 산(2m): 동 2645~2653, 북 1161~1169 → 8.192km 중 8km
e0,n1=2645,1169
def one(a):
    e,n=a;h=tifffile.imread(S+f'lv/h/{e}_{n}.tif');o=tifffile.imread(S+f'lv/o/{e}_{n}.tif')[...,:3]
    if h.shape!=(500,500): h=nd.zoom(h,500/h.shape[0],order=1)
    if o.shape[0]!=500: o=np.asarray(Image.fromarray(o).resize((500,500),Image.LANCZOS))
    return e,n,h,o
H2=np.zeros((4000,4000),np.float32);O2=np.zeros((4000,4000,3),np.uint8)
with ThreadPoolExecutor(8) as ex:
    for e,n,h,o in ex.map(one,[(e,n) for e in range(e0,e0+8) for n in range(n1-8,n1)]):
        y=(n1-1-n)*500;x=(e-e0)*500;H2[y:y+500,x:x+500]=h;O2[y:y+500,x:x+500]=o
print('read',time.time()-t0)
def nrm(H,s):
    gy,gx=np.gradient(H,s);l=np.sqrt(gx*gx+gy*gy+1);return np.dstack([-gx/l,1/l,-gy/l]).astype(np.float32)
# 해 그늘: 해 쪽을 한 축으로 돌려 누적 최대(지평선)로 한 번에
def shadow(H,s,sd):
    az=np.arctan2(sd[0],sd[2]);tan=sd[1]/np.hypot(sd[0],sd[2]);n=H.shape[0];ux,uz=np.sin(az),np.cos(az);c=(n-1)/2;R=int(n*1.4143)+4;r=(np.arange(R)-(R-1)/2);a,b=np.meshgrid(r,r,indexing='ij')
    rz=c+a*uz+b*ux;rx=c+a*ux-b*uz   # a 증가 = 해 쪽
    h=nd.map_coordinates(H,[rz,rx],order=1,mode='constant',cval=-1e4);k=h-a*s*tan   # 해 쪽 점의 (높이 − 거리·tan)
    mx=np.maximum.accumulate(k[::-1],0)[::-1];d=np.vstack([mx[1:],k[-1:]])-k      # 양수 = 가려짐(m)
    lit=np.clip(1-(d+2)/14,0,1)
    zz,xx=np.mgrid[0:n,0:n].astype(np.float32);zz-=c;xx-=c
    return nd.map_coordinates(lit.astype(np.float32),[zz*uz+xx*ux+(R-1)/2,zz*ux-xx*uz+(R-1)/2],order=1)
def sdir(az,el): a,e=np.radians(az),np.radians(el);return np.array([np.cos(e)*np.sin(a),np.sin(e),np.cos(e)*np.cos(a)])
# 하늘 보임: 16방향 지평선 각(16m 격자)
def sky(H,s,dirs=12,steps=(1,2,3,5,8,12,18,27,40,60,90)):
    v=np.zeros_like(H)
    for i in range(dirs):
        a=2*np.pi*i/dirs;t=np.zeros_like(H)
        for k in steps: t=np.maximum(t,(nd.shift(H,(-k*np.sin(a),-k*np.cos(a)),order=1,mode='nearest')-H)/(k*s))
        v+=1/(1+t*t)          # cos²(지평선)
    return v/dirs
H16=H4[:4748//4*4,:4748//4*4].reshape(1187,4,1187,4).mean((1,3));H8=H4.reshape(2374,2,2374,2).mean((1,3))
T={'day':sdir(238,47.9),'sun':sdir(285,7),'moon':sdir(40,38)}
with ThreadPoolExecutor(4) as ex:
    fs=[ex.submit(shadow,H8,8,T['day']),ex.submit(shadow,H8,8,T['sun']),ex.submit(shadow,H8,8,T['moon']),ex.submit(sky,H16,16)];sd,ss,sm,av=[f.result() for f in fs]
print('shade',time.time()-t0,'av',av.min(),av.mean())
# 사진 찍을 때의 해 방향: 음영과 가장 잘 맞는 방향
lin=lambda o:np.where(o/255<=.04045,o/255/12.92,((o/255+.055)/1.055)**2.4).astype(np.float32)
o8=lin(O4.reshape(2374,2,2374,2,3).mean((1,3)));L=o8@np.array([.2126,.7152,.0722],np.float32);n8=nrm(H8,8);sl=n8[...,1];M=(sl<.9)&(sl>.45)&(L<.5);best=(-9,)
idx=np.flatnonzero(M.ravel());idx=idx[::37]
def tr(a):
    az,el=a;d=sdir(az,el);q=(np.clip(n8@d.astype(np.float32),0,1)*shadow(H16,16,d).repeat(2,0).repeat(2,1)).ravel()[idx];return np.corrcoef(np.sqrt(q),np.log(L.ravel()[idx]+.01))[0,1],az,el
with ThreadPoolExecutor(8) as ex: R_=sorted(ex.map(tr,[(a,e) for a in range(0,76,8) for e in range(36,66,5)]))[::-1];best=R_[0];print(R_[:4])
print('photo sun',best,time.time()-t0);ph=sdir(best[1],best[2]);sp=shadow(H8,8,ph)
json.dump(dict(photo=[float(x) for x in best],hero=[e0*1000-E,N-n1*1000,8000]),open(S+'nr/hi/m.json','w'))
up=lambda a,n:np.asarray(Image.fromarray(a.astype(np.float32)).resize((n,n),Image.BICUBIC))
def out(name,H,O,s,box):
    n=H.shape[0];x0,z0=box;nn=nrm(H,s);
    zz,xx=np.mgrid[0:n,0:n];gx=(x0+(xx+.5)*s-(m['E0']-E))/8-.5;gz=(z0+(zz+.5)*s-(N-m['Ntop']))/8-.5
    f=lambda a,k=1:nd.map_coordinates(a,[gz/k,gx/k],order=1,mode='nearest')
    psh,day,sun,moon,ao=f(sp),f(sd),f(ss),f(sm),f(av,2)
    W=np.array([.2126,.7152,.0722],np.float32);o=lin(O);Lm=nd.gaussian_filter(o@W,8/s);sst=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
    nl=np.clip(nn@ph.astype(np.float32),0,1)*psh;dark=1-sst(.05,.11,Lm);sh=dark*(1-sst(.05,.3,nl));nl=np.maximum(nl,(1-dark)*.55*sst(.0,.3,1-sh));nl=nl*(1-sh)
    rk=nn[...,1]<.72;a_=np.median(o[rk&(sh>.8)][::7],0);b_=np.median(o[rk&(sh<.05)&(nl>.6)][::7]/nl[rk&(sh<.05)&(nl>.6)][::7,None],0);print(name,'shade rock',a_,'lit rock',b_)
    B=np.array([1.,.96,.9],np.float32);A=(a_/np.maximum(b_,1e-3)*B*2.1).astype(np.float32)
    k=A*(.4+.6*ao[...,None])+B*nl[...,None]*(1-A.mean());kl=(k@W)[...,None];k=k/kl*np.maximum(kl,Lm[...,None]/.62)/(.95*ph[1]+.12);alb=o/np.clip(k,.05,1.6)*.80
    alb=alb+((alb@W)[...,None]*np.array([1.01,1.,.97],np.float32)-alb)*(.65*sh)[...,None]
    l=alb@np.array([.2126,.7152,.0722],np.float32);cap=.55;alb*=np.where(l>.3,(.3+(cap-.3)*(1-np.exp(-(l-.3)/(cap-.3))))/np.maximum(l,1e-4),1)[...,None];alb=np.clip(alb,0,1).astype(np.float32)
    srgb=np.where(alb<=.0031308,alb*12.92,1.055*alb**(1/2.4)-.055)
    R=4096;Image.fromarray((srgb*255+.5).astype(np.uint8)).resize((R,R),Image.LANCZOS).save(S+f'nr/hi/{name}_c.jpg',quality=90,subsampling=0)
    # 노멀 xz + 하늘 보임, 그늘은 따로(낮·노을)
    Image.fromarray((np.dstack([nn[...,0]*.5+.5,nn[...,2]*.5+.5,ao])*255+.5).astype(np.uint8)).resize((R,R),Image.LANCZOS).save(S+f'nr/hi/{name}_n.png')
    Image.fromarray((np.dstack([day,sun,moon])*255+.5).astype(np.uint8)).resize((2048,2048),Image.LANCZOS).save(S+f'nr/hi/{name}_s.png');print(name,time.time()-t0,'alb mean',alb.mean((0,1)))
with ThreadPoolExecutor(2) as ex: [f.result() for f in [ex.submit(out,'far',H4,O4,4,(m['E0']-E,N-m['Ntop'])),ex.submit(out,'hero',H2,O2,2,(e0*1000-E,N-n1*1000))]]
H8h=H2.reshape(1000,4,1000,4).mean((1,3)).astype('<f4');H8h.tofile(S+'nr/hi/hero8.f32')
# 코스 위 그늘 확인
c=json.load(open('<저장소>/docs/plans/2026-12-23-alpine-track/course.json'))['points']
for nme,a in (('day',sd),('sunset',ss),('moon',sm)): print(nme,'코스에 해가 드는 비율',np.mean([a[int((p['z']-(N-m['Ntop']))/8),int((p['x']-(m['E0']-E))/8)]>.5 for p in c]).round(2))
a=[Image.open(S+f'nr/hi/hero_{k}').convert('RGB').resize((700,700)) for k in ('c.jpg','n.png','s.png')];q=Image.new('RGB',(2100,700));[q.paste(x,(i*700,0)) for i,x in enumerate(a)];q.save(S+'px/hero.jpg')
