import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter as gf
R='<저장소>/.assets-cache/canyon/';O='<작업 폴더>/game/public/assets/canyon/';W=np.array([.2126,.7152,.0722])
lin=lambda a:np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4);srgb=lambda a:np.where(a<=.0031308,a*12.92,1.055*np.maximum(a,1e-6)**(1/2.4)-.055)
def load(f,box,size):return lin(np.asarray(Image.open(f).convert('RGB').crop(box).resize(size,Image.LANCZOS)).astype(np.float64)/255)
def tile(a,f=.16):
    for ax in(1,0):
        n=a.shape[ax];b=int(n*f);a=np.moveaxis(a,ax,0);w=np.linspace(0,1,b)[:,None,None];w=w*w*(3-2*w);h=a[:n-b].copy();h[:b]=a[:b]*w+a[n-b:]*(1-w);a=np.moveaxis(h,0,ax)
    return a
def flat(a,s,k=.85):L=a@W;return a*((L.mean()/np.maximum(gf(L,s),1e-3))**k)[...,None]
def out(name,a,size,bump,sm=(1.0,8.0)):
    a=tile(a);r=np.clip(a/a.reshape(-1,3).mean(0)*.4,0,1);im=np.asarray(Image.fromarray((srgb(r)*255).round().astype(np.uint8)).resize(size,Image.LANCZOS));L=lin(im/255.)@W;l=np.log(np.maximum(L,1e-3));h=gf(l,sm[0],mode='wrap')-.6*gf(l,sm[1],mode='wrap');gx=(np.roll(h,-1,1)-np.roll(h,1,1))*bump;gy=(np.roll(h,-1,0)-np.roll(h,1,0))*bump
    n=np.stack([-gx,gy,np.ones_like(gx)],-1);n/=np.linalg.norm(n,axis=-1,keepdims=True);Image.fromarray(im).save(O+name+'_c.png');Image.fromarray(((n*.5+.5)*255).round().astype(np.uint8)).save(O+name+'_n.png');print(name,im.shape,im.reshape(-1,3).std(0).round(1));return im
o=R+'pd/organ.jpg';A=out('wallA',flat(load(o,(100,250,690,720),(1180,940)),130),(1024,1024),2.2);B=out('wallB',flat(load(o,(1235,690,1700,880),(1860,760)),150),(1024,512),1.6);C=out('wallC',flat(load(o,(790,420,1040,860),(1000,1760)),160),(512,1024),1.8)
f=R+'pd/f15.jpg';k=5351/2200;D=out('fine',flat(load(f,tuple(int(v*k) for v in(150,20,1470,400)),(2640,760)),170),(2048,1024),1.5);G=out('slab',flat(load(f,tuple(int(v*k) for v in(640,760,2140,1050)),(3000,580)),170),(2048,512),1.2)
c=R+'scans/cliff_side/cliff_side_';d=lin(np.asarray(Image.open(c+'diff_4k.jpg').convert('RGB').resize((2048,2048),Image.LANCZOS))/255.);r=np.clip(d/d.reshape(-1,3).mean(0)*.4,0,1);Image.fromarray((srgb(r)*255).astype(np.uint8)).save(O+'ledge_c.png');Image.open(c+'nor_gl_4k.jpg').convert('RGB').resize((2048,2048),Image.LANCZOS).save(O+'ledge_n.png')
q=R+'scans/red_laterite_soil_stones/red_laterite_soil_stones_';d=lin(np.asarray(Image.open(q+'diff_2k.jpg').convert('RGB'))/255.);r=np.clip(d/d.reshape(-1,3).mean(0)*.4,0,1);Image.fromarray((srgb(r)*255).astype(np.uint8)).save(O+'soil_c.png');Image.open(q+'nor_gl_2k.jpg').convert('RGB').save(O+'soil_n.png')
q=R+'scans/red_sand/red_sand_';d=lin(np.asarray(Image.open(q+'diff_2k.jpg').convert('RGB'))/255.);r=np.clip(d/d.reshape(-1,3).mean(0)*.4,0,1);Image.fromarray((srgb(r)*255).astype(np.uint8)).save(O+'sand_c.png');Image.open(q+'nor_gl_2k.jpg').convert('RGB').save(O+'sand_n.png')
T=Image.new('RGB',(2048,1100));x=0
for a in(A,B,C):i=Image.fromarray(a);i.thumbnail((512,512));T.paste(i,(x,0));x+=520
i=Image.fromarray(D);i.thumbnail((1000,500));T.paste(i,(0,540));i=Image.fromarray(G);i.thumbnail((1000,500));T.paste(i,(1024,540));T.save('tex.jpg',quality=88)
