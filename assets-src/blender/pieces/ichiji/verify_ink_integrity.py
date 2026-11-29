"""Compare immutable lettering inputs with an approved pre-carving checkout.

Geometry-byte equality belonged to the earlier color-only stage. Real carving
intentionally changes top geometry, UVs, material layout, and embedded maps.
"""
import hashlib
import json
import sys
import struct
from pathlib import Path
root=Path(__file__).resolve().parents[4]
baseline=Path(sys.argv[1]).resolve()
source=Path(__file__).resolve().parent
checks=[]
for filename in ('glyph-atlas.png','pieces.json','shape-profiles.json','lettering.py','lettering-evidence.json','ink-palette.json'):
 relative=source.relative_to(root)/filename
 current,prior=(root/relative).read_bytes(),(baseline/relative).read_bytes()
 assert (json.loads(current)==json.loads(prior) if filename.endswith('.json') else current==prior),filename+': lettering input changed'
 checks.append(filename)
def positions(path, wood_only=False):
 data=path.read_bytes();length=struct.unpack_from('<I',data,12)[0]
 doc=json.loads(data[20:20+length]);binary=data[28+length:]
 points=set()
 assert all('uri' not in b for b in doc.get('buffers',[])), 'External GLB buffer'
 assert all('bufferView' in image for image in doc.get('images',[])), 'External GLB image'
 for mesh in doc['meshes']:
  if wood_only and not mesh['name'].endswith('_Wood'):continue
  for primitive in mesh['primitives']:
   accessor=doc['accessors'][primitive['attributes']['POSITION']]
   assert accessor['componentType']==5126 and accessor['type']=='VEC3'
   view=doc['bufferViews'][accessor['bufferView']]
   offset=view.get('byteOffset',0)+accessor.get('byteOffset',0)
   stride=view.get('byteStride',12)
   for i in range(accessor['count']):
    points.add(tuple(round(v,6) for v in struct.unpack_from('<fff',binary,offset+i*stride)))
 return points
geometry=[]
for piece in json.loads((source/'pieces.json').read_text()):
 relative=Path('public/models/pieces/ichiji')/piece['exportFile']
 old=positions(baseline/relative,wood_only=True);new=positions(root/relative)
 assert old and old<=new,(piece['id'],'original bevel/exterior vertex changed',list(old-new)[:3])
 geometry.append(dict(id=piece['id'],originalBevelAndExteriorVerticesPreserved=len(old),glbSelfContained=True))
result=dict(ok=True,scope='Immutable Seifu lettering, fit, profile, and palette inputs across the intentional carving migration',inputsUnchanged=checks,geometry=geometry,authoredAtlasSha256=hashlib.sha256((source/'glyph-atlas.png').read_bytes()).hexdigest(),geometryValidation='surface-geometry.json and reopened blend verifier',materialValidation='verification.json')
(source/'ink-integrity.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8',newline='\n')
print(json.dumps(result))
