# 세로 선형: LP — 땅과의 차(L1)를 최소로, 경사·고비/골 곡률 상한을 지킨다. 결과를 제어점 y로.
import sys,json,numpy as np,scipy.sparse as sp;from scipy.optimize import linprog;from scipy import ndimage as nd
S='<작업 폴더>/lay/';i=json.load(open(S+sys.argv[1]));c=json.load(open(S+'crop.json'));n=c['n'];H=np.fromfile(S+'smooth.f32','<f4').reshape(n,n)
x,z,lx,lz,v=(np.array(i[k]) for k in('px','pz','lx','lz','v'));N=len(x);h=i['len']/N;sm=lambda X,Z:nd.map_coordinates(H,[(Z-c['z0'])/4,(X-c['x0'])/4],order=1)
g=(sm(x,z)*2+sm(x+lx*14,z+lz*14)+sm(x-lx*14,z-lz*14))/4
s=np.arange(N)*h;a,b=i['startS']-150,i['startS']+80;L=N*h;flat=((s-a)%L)<((b-a)%L)
G=np.where(flat,.010,i.get('G',.075));near=np.array([v.take(np.arange(k-6,k+15),mode='wrap').min() for k in range(N)])<33;G=np.where(near,np.minimum(G,i.get("Gn",.05)),G);Kc=np.minimum(1/250,.32*9.81/np.maximum(v,20)**2);Ks=np.minimum(1/220,.7*9.81/np.maximum(v,20)**2)
I=sp.eye(N,format='csr');P=sp.csr_matrix((np.ones(N),(np.arange(N),(np.arange(N)+1)%N)),(N,N));D=(P-I)/h;D2=(P-2*I+P.T)/h**2;Z=sp.csr_matrix((N,N))
A=sp.vstack([sp.hstack([I,-I,]),sp.hstack([-I,-I]),sp.hstack([D,Z]),sp.hstack([-D,Z]),sp.hstack([-D2,Z]),sp.hstack([D2,Z])]);bb=np.r_[g,-g,G,G,Kc,Ks]
r=linprog(np.r_[np.zeros(N),np.ones(N)],A_ub=A,b_ub=bb,bounds=[(None,None)]*N+[(0,None)]*N,method='highs');assert r.status==0,r.message
json.dump(dict(y=list(r.x[:N])),open(S+sys.argv[2],'w'));print('평균차 %.1f 최대 %.1f 출발면 %.1f'%(np.abs(r.x[:N]-g).mean(),np.abs(r.x[:N]-g).max(),r.x[int(i['startS']/h)]))
