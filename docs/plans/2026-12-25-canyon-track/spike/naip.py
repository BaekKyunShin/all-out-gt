import urllib.request,urllib.parse,io,time,numpy as np
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
Image.MAX_IMAGE_PIXELS=None
E0,N0=620272.373+1750,4278833.252-2200  # 세계 원점
x0,z0,w,h,m=-700,-1000,1800,2000,.5;T=1000
im=Image.new('RGB',(int(w/m),int(h/m)))
def go(a):
    i,j=a;W=min(T,int(w/m)-i);Hh=min(T,int(h/m)-j);b=(E0+x0+i*m,N0-(z0+(j+Hh)*m),E0+x0+(i+W)*m,N0-(z0+j*m))
    q=urllib.parse.urlencode({'bbox':','.join(map(str,b)),'bboxSR':26912,'imageSR':26912,'size':f'{W},{Hh}','f':'image','format':'png','bandIds':'0,1,2','interpolation':'RSP_BilinearInterpolation'})
    for k in range(4):
        try:return a,Image.open(io.BytesIO(urllib.request.urlopen(urllib.request.Request('https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?'+q,headers={'User-Agent':'generic-client'}),timeout=50).read())).convert('RGB')
        except Exception as e:er=e;time.sleep(1+k)
    raise er
with ThreadPoolExecutor(6) as p:
    for (i,j),t in p.map(go,[(i,j) for i in range(0,im.width,T) for j in range(0,im.height,T)]):im.paste(t,(i,j))
im.save('naip.png');print(im.size)
