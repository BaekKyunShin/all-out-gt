import sys,json;S='<작업 폴더>/';sys.path.insert(0,S+'pylib')
import numpy as np
from scipy import ndimage as nd
m=json.load(open(S+'lv/m.json'));H=np.load(S+'lv/H4.npy');E,N=m['E'],m['N']
c=json.load(open('<저장소>/docs/plans/2026-12-23-alpine-track/course.json'))['points'][::12]
x0,z0=m['E0']-E,N-m['Ntop'];px=np.array([p['x'] for p in c]);pz=np.array([p['z'] for p in c]);h0=np.array([H[int((z-z0)/4),int((x-x0)/4)] for x,z in zip(px,pz)])
d=np.concatenate([np.arange(30,600,12),np.arange(600,9000,40)])
for az in range(0,360,10):
    a=np.radians(az);X=px[:,None]+d*np.sin(a);Z=pz[:,None]+d*np.cos(a);q=nd.map_coordinates(H,[(Z-z0)/4,(X-x0)/4],order=1,mode='constant',cval=0)
    e=np.degrees(np.arctan((q-h0[:,None]-1.5)/d)).max(1);print(az,'중앙',round(np.median(e),1),'최대',round(e.max(),1),'6도 해가 드는 비율',round((e<6.1).mean(),2),'9도',round((e<9).mean(),2))
