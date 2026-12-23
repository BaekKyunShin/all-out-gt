import sys,os,json,re;S='<작업 폴더>/';sys.path.insert(0,S+'pylib')
import numpy as np,tifffile
from concurrent.futures import ThreadPoolExecutor
c=json.load(open(S+'lv/c.json'));E0=int(c['E']//1000)-9;N0=int(c['N']//1000)-9;n=19
# 행 0 = 북쪽. 4m 격자(1km = 250칸)
H=np.full((n*250,n*250),np.nan,np.float32);O=np.zeros((n*250,n*250,3),np.uint8)
def one(f):
    e,m=map(int,re.match(r'(\d+)_(\d+)',f[1]).groups());x=(e-E0)*250;y=(N0+n-1-m)*250
    if not(0<=x<n*250 and 0<=y<n*250): return
    a=tifffile.imread(S+f'lv/{f[0]}/{f[1]}')
    if f[0]=='h':
        a=a.astype(np.float32);a[a<-100]=np.nan;H[y:y+250,x:x+250]=a.reshape(250,2,250,2).mean((1,3))
    else: O[y:y+250,x:x+250]=a[...,:3].reshape(250,2,250,2,3).mean((1,3)).astype(np.uint8)
L=[(t,f) for t in 'ho' for f in os.listdir(S+'lv/'+t)]
with ThreadPoolExecutor(8) as ex: list(ex.map(one,L))
print('빈칸 높이%.1f%% 사진%.1f%%'%(np.isnan(H).mean()*100,(O.sum(2)==0).mean()*100),'E0',E0,'N위',N0+n)
np.save(S+'lv/H4.npy',H);np.save(S+'lv/O4.npy',O)
json.dump(dict(E0=E0*1000,Ntop=(N0+n)*1000,mpp=4,size=n*250,E=c['E'],N=c['N']),open(S+'lv/m.json','w'))
