# 비침·그늘용 성긴 메시와 줄인 먼 땅
import numpy as np,fast_simplification as fs
O='<작업 폴더>/game/public/assets/canyon/'
def rd(n):
    b=open(O+n,'rb').read();a,m=np.frombuffer(b,'<u4',2);o=8;v=np.frombuffer(b,'<f4',a*3,o).reshape(-1,3);o+=a*12;n_=np.frombuffer(b,'i1',a*4,o).reshape(-1,4);o+=a*4;s=np.frombuffer(b,'u1',a*4,o).reshape(-1,4);o+=a*4;return v,np.frombuffer(b,'<u4',m,o).reshape(-1,3),n_,s
from scipy.spatial import cKDTree
def wr(name,v,f,src):
    d,i=cKDTree(src[0]).query(v,workers=-1);o=open(O+name,'wb');np.array([len(v),len(f)*3],'<u4').tofile(o);v.astype('<f4').tofile(o);src[2][i].tofile(o);src[3][i].tofile(o);f.astype('<u4').tofile(o);print(name,len(v),len(f))
a=rd('near.bin')
v,f=fs.simplify(a[0].copy(),a[1].astype(np.int32),target_count=260000,agg=5);wr('near_low.bin',v,f,a)
b=rd('far.bin')
k=np.unique(b[1]);v,f=fs.simplify(b[0].copy(),b[1].astype(np.int32),target_reduction=.8,agg=7);wr('far_low.bin',v,f,b)
