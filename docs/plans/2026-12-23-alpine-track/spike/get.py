import json,subprocess
S='<작업 폴더>/nr/';L=[]
for e in (2646,2647,2648):
    for n in (1164,1165):
        b='https://data.geo.admin.ch/'
        L.append((f'{b}ch.swisstopo.swissimage-dop10/swissimage-dop10_2024_{e}-{n}/swissimage-dop10_2024_{e}-{n}_0.1_2056.tif',f'raw/o_{e}_{n}.tif'))
        L.append((f'{b}ch.swisstopo.swissalti3d/swissalti3d_2025_{e}-{n}/swissalti3d_2025_{e}-{n}_0.5_2056_5728.tif',f'raw/h_{e}_{n}.tif'))
for id in ('rock_face_03','aerial_grass_rock','leafy_grass','forest_ground_04','rock_face_01','gravel_floor_02'):
    d=json.loads(subprocess.run(['curl','-s',f'https://api.polyhaven.com/files/{id}'],capture_output=True,text=True).stdout)
    for k,o in (('Diffuse','c'),('nor_gl','n'),('arm','r')):
        try: L.append((d[k]['2k']['jpg']['url'],f'tex/{id}_{o}.jpg'))
        except KeyError: print('없음',id,k,list(d)[:12])
open(S+'u.txt','w').write('\n'.join(f'url="{u}"\noutput="{S}{o}"' for u,o in L))
