import json,subprocess,re
S='<작업 폴더>/nr/';L={}
u='https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swisssurface3d-raster/items?bbox=8.02,46.61,8.09,46.655&limit=100'
while u:
    d=json.loads(subprocess.run(['curl','-s',u],capture_output=True,text=True).stdout)
    for f in d.get('features',[]):
        m=re.search(r'_(\d{4})_(\d+)-(\d+)',f['id'])
        for a in f['assets'].values():
            if a['href'].endswith('.tif'):
                k=(int(m[2]),int(m[3]))
                if 2645<=k[0]<=2649 and 1163<=k[1]<=1166 and (k not in L or int(m[1])>L[k][0]): L[k]=(int(m[1]),a['href'])
    n=[l['href'] for l in d.get('links',[]) if l['rel']=='next'];u=n[0] if n else None
print(len(L),list(L.values())[:1]);open(S+'u2.txt','w').write('\n'.join(f'url="{h}"\noutput="{S}raw/s_{k[0]}_{k[1]}.tif"' for k,(y,h) in L.items()))
