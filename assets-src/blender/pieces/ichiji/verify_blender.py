import collections
import hashlib
import json
import runpy
from pathlib import Path
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

root=Path(bpy.data.filepath).parent
assert hashlib.sha256((root/'glyph-atlas.png').read_bytes()).hexdigest()=='4bc41f5e7c4fe12db8e72e04ef7abc6a67436ebe407ef95515ded797e2dc1cc9'
pieces=json.loads((root/'pieces.json').read_text());profiles=json.loads((root/'shape-profiles.json').read_text())
manifest=json.loads((root.parents[3]/'public/models/pieces/ichiji/manifest.json').read_text())
fit_lettering=runpy.run_path(str(root/'lettering.py'))['fit_lettering']
atlas=bpy.data.images['Ichiji_Glyph_Atlas'];alpha=list(atlas.pixels)[3::4]
assert atlas.packed_file and atlas.filepath=='//glyph-atlas.png'
expected_images={'Ichiji_Glyph_Atlas'}|{'Surface_'+id+suffix for id in ['Wood','Endgrain']+[p['id'] for p in pieces] for suffix in ['_Color','_Roughness','_Normal']}
environment_images={name+suffix for name in ('Shogi_Warm_Wood','Shogi_Dark_Wood','Shogi_Floor_Wood') for suffix in ('_Color','_Roughness','_Normal')}
expected_images |= environment_images
images=[i for i in bpy.data.images if i.source!='VIEWER']
assert {i.name for i in images}==expected_images, {i.name for i in images}^expected_images
for image in images:
 assert image.packed_file,image.name
 if image.name.startswith('Surface_') or image.name in environment_images:
  assert image.filepath=='//'+image.name+'.png'
  assert image.colorspace_settings.name==('sRGB' if image.name.endswith('_Color') else 'Non-Color')
texts=['generate.py','surface.py','lettering.py','pieces.json','shape-profiles.json','ink-palette.json','verify_blender.py']
for name in texts:
 assert bpy.data.texts[name].as_string()==(root/name).read_text(),name
 assert bpy.data.texts[name].filepath=='//'+name
for name in ('environment_materials.py','wood_chroma.py'):
 assert bpy.data.texts[name].as_string()==(root.parents[1]/name).read_text(),name
 assert bpy.data.texts[name].filepath.replace('\\','/')=='//../../'+name
scene=bpy.data.scenes['Ichiji_Export'];reports=[]
assert len(scene.objects)==30
for piece in pieces:
 id=piece['id'];obj=scene.objects[id];assert obj.type=='EMPTY' and obj['glyph']==piece['glyph']
 assert tuple(obj.location)==(0,0,0) and tuple(obj.scale)==(1,1,1) and tuple(obj.rotation_euler)==(0,0,0)
 assert len(obj.children)==1
 body=obj.children[0];assert body.name==id+'_Surface' and body.type=='MESH'
 m=body.data;vertices=[tuple(v.co) for v in m.vertices];p=profiles[piece['shapeProfile']]
 edges=collections.Counter();directed=collections.Counter()
 for face in m.polygons:
  assert face.area>1e-14,(id,'degenerate face',face.index)
  for a,b in zip(face.vertices,list(face.vertices[1:])+[face.vertices[0]]):edges[tuple(sorted((a,b)))]+=1;directed[a,b]+=1
 assert all(v==2 for v in edges.values()),(id,collections.Counter(edges.values()))
 assert all(directed[b,a]==count for (a,b),count in directed.items()),(id,'winding')
 assert len(vertices)-len(edges)+len(m.polygons)==2,(id,'Euler')
 assert min(v[2] for v in vertices)==0
 assert any(all(abs(vertices[i][2])<1e-7 for i in f.vertices) for f in m.polygons)
 dims=[max(v[a] for v in vertices)-min(v[a] for v in vertices) for a in range(3)]
 assert all(abs(a-b)<.012 for a,b in zip(dims,[p['width'],p['length'],p['baseThickness']]))
 def top(y):return p['baseThickness']+(y/p['length']+.5)*(p['tipThickness']-p['baseThickness'])
 top_vertices={i for face in m.polygons if face.material_index==1 for i in face.vertices}
 depths=[top(vertices[i][1])-vertices[i][2] for i in top_vertices]
 assert max(depths)>.0079,(id,'missing below-face floor')
 assert any(.001<d<.007 for d in depths),(id,'missing slope')
 evidence=manifest['surfaceEvidence'][id]
 bvh=BVHTree.FromPolygons(vertices,[tuple(f.vertices) for f in m.polygons])
 def hit(point):
  x,y=point;location,_,_,_=bvh.ray_cast(Vector((x,y,1)),Vector((0,0,-1)))
  assert location is not None
  return top(y)-location.z
 for point in evidence['floorProbes']:assert hit(point)>.0077,(id,'floor probe',point,hit(point))
 for probe in evidence['componentProbes']:assert hit(probe['point'])>probe['expectedDepth']*.5,(id,'uncut native component',probe)
 for point in evidence['counterProbes']:assert abs(hit(point))<1e-6,(id,'counter cut',point,hit(point))
 if id=='Bishop':assert len(evidence['counterProbes'])==3
 fit=fit_lettering(piece,p,tuple(atlas.size),alpha);assert fit==manifest['letteringFits'][id]
 assert len(vertices)<=manifest['surfaceSpec']['maxVerticesPerPiece']
 for face in m.polygons:
  if face.material_index==1:continue
  uv=[m.uv_layers.active.data[i].uv for i in face.loop_indices]
  area=sum(uv[i].x*uv[(i+1)%len(uv)].y-uv[(i+1)%len(uv)].x*uv[i].y for i in range(len(uv)))
  assert abs(area)>1e-12,(id,'collapsed side UV',face.index)
 reports.append(dict(id=id,vertices=len(vertices),polygons=len(m.polygons),watertight=True,oppositeWinding=True,euler=2,maxDepth=max(depths),floorProbes=len(evidence['floorProbes']),raisedCounters=len(evidence['counterProbes']),cutComponents=len(evidence['componentProbes']),dimensions=dims,flatBottom=True,letteringFitUnchanged=True))
result=dict(ok=True,pieces=reports,packedImages=len(images),sourcePhotoImages=[],portableTexts=texts,geometry='single closed wedge with recessed top; no coincident lettering plane')
output=root.parents[3]/'test-results/piece-verification'
output.mkdir(parents=True,exist_ok=True)
(output/'blender-verification.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8',newline='\n')
