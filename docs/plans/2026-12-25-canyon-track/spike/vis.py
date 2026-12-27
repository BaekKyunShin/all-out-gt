import numpy as np
from scipy.ndimage import map_coordinates as mc, gaussian_filter as gf, minimum_filter as mn
import rasterio,warnings;warnings.filterwarnings('ignore')
O='<작업 폴더>/game/public/assets/canyon/';H=np.load('graded.npy')
def sky(v,nn,G,x0,z0,st,far,k=12):
    q=v+nn*1.2;acc=np.zeros(len(v),np.float32);tot=0;R=[];r=1.5*st
    while r<far:R.append(r);r*=1.45
    for a in np.arange(k)*2*np.pi/k+.13:
        dx,dz=np.sin(a),np.cos(a);t=np.full(len(v),-9.,np.float32)
        for r in R:np.maximum(t,(mc(G,[(q[:,2]+dz*r-z0)/st,(q[:,0]+dx*r-x0)/st],order=1,mode='nearest')-q[:,1])/r,out=t)
        # 이 방위에서 하늘이 보이는 몫(면 기울기의 코사인 가중)
        el=np.arctan(np.maximum(t,-.2));c=np.cos(el);s=np.sin(el);nh=nn[:,0]*dx+nn[:,2]*dz;acc+=np.maximum(0,nn[:,1]*.5*(1-s*s)+nh*.5*(np.pi/2-el-s*c));tot+=1
    return np.clip(acc/tot,0,1)
def normals(v,f):
    n=np.zeros_like(v);c=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]])
    for i in range(3):
        for a in range(3):n[:,a]+=np.bincount(f[:,i],c[:,a],len(v))
    return n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-9)
def save(name,v,f,n,s,ft=np.float32(0)):
    ft=np.broadcast_to(ft,len(v))
    np.array([len(v),len(f)*3],'<u4').tofile(O+name);o=open(O+name,'ab');v.astype('<f4').tofile(o);np.c_[(n*127).round(),np.zeros(len(v))].astype('i1').tofile(o);np.c_[s*255,np.clip(ft*2+128,0,255),s*0,s*0].round().astype('u1').tofile(o);f.astype('<u4').tofile(o);print(name,len(v),len(f))
z=np.load('mesh.npz');v,f=z['v'].astype(np.float32),z['f'];n=normals(v,f)
if n[:,1].mean()<0:f=f[:,::-1];n=-n
s=sky(v,n,H,-1750,-2200,1,420);print('하늘 보임',np.percentile(s,[5,25,50,75]).round(2));B=np.load('contact.npy');save('near.bin',v,f,n,s,v[:,1]-mc(B,[v[:,2]+2200,v[:,0]+1750],order=1))
