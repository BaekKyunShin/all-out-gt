import numpy as np,sys
from scipy.ndimage import map_coordinates as mc
H=np.load('graded.npy');az,el,step,name=float(sys.argv[1]),float(sys.argv[2]),int(sys.argv[3]),sys.argv[4]
a=H[::step,::step];z0,z1,x0,x1=[(v)//step for v in(1200,3200,1050,2850)];jj,ii=np.mgrid[z0:z1,x0:x1].astype(np.float32);dx,dz=np.sin(np.radians(az)),np.cos(np.radians(az));t=np.tan(np.radians(el));s=np.full(jj.shape,-1e3,np.float32);R=min(1900,230/t);r=1.5
while r<R:
    np.maximum(s,mc(a,[jj+dz*r/step,ii+dx*r/step],order=1,mode='nearest')-r*t,out=s);r+=max(step*.8,r*.02)
s.astype('<f2').tofile('<작업 폴더>/game/public/assets/canyon/'+name);print(name,s.shape)
