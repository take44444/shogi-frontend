"""Compare the color-only output with a lettering-approved checkout.

Usage: python3 assets-src/blender/pieces/ichiji/verify_ink_integrity.py BASELINE_ROOT
The browser verifier separately checks decoded effective shu and authored alpha.
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[4]
baseline = Path(sys.argv[1]).resolve()
source = Path(__file__).resolve().parent


def glb(path):
    data = path.read_bytes()
    length = struct.unpack_from('<I', data, 12)[0]
    document = json.loads(data[20:20 + length])
    offset = 20 + length
    binary_length = struct.unpack_from('<I', data, offset)[0]
    return document, data[offset + 8:offset + 8 + binary_length]


def view(document, binary, index):
    item = document['bufferViews'][index]
    start = item.get('byteOffset', 0)
    return binary[start:start + item['byteLength']]


pieces = json.loads((source / 'pieces.json').read_text())
promoted = {p['promotion'] for p in pieces if p['promotion']}
reports = []
for piece in pieces:
    relative = Path('public/models/pieces/ichiji') / piece['exportFile']
    before, before_binary = glb(baseline / relative)
    after, after_binary = glb(root / relative)
    assert before['nodes'] == after['nodes'], piece['id'] + ': placement changed'
    assert len(before['meshes']) == len(after['meshes'])
    for old_mesh, new_mesh in zip(before['meshes'], after['meshes']):
        assert old_mesh == new_mesh, piece['id'] + ': mesh structure changed'
        for primitive in old_mesh['primitives']:
            for index in list(primitive['attributes'].values()) + [primitive['indices']]:
                old_accessor, new_accessor = before['accessors'][index], after['accessors'][index]
                assert old_accessor == new_accessor, piece['id'] + ': accessor changed'
                assert view(before, before_binary, old_accessor['bufferView']) == view(after, after_binary, new_accessor['bufferView']), piece['id'] + ': geometry/UV bytes changed'
    wood_index = next(mesh for mesh in before['meshes'] if mesh['name'].endswith('_Wood'))['primitives'][0]['material']
    assert before['materials'][wood_index] == after['materials'][wood_index], piece['id'] + ': wood material changed'
    if piece['id'] not in promoted:
        assert before['materials'] == after['materials'], piece['id'] + ': normal material changed'
        for old, new in zip(before['images'], after['images']):
            assert view(before, before_binary, old['bufferView']) == view(after, after_binary, new['bufferView']), piece['id'] + ': normal texture changed'
    reports.append({'id': piece['id'], 'geometryAndUvBytesUnchanged': True, 'placementUnchanged': True, 'woodMaterialUnchanged': True, 'normalMaterialAndTextureUnchanged': True if piece['id'] not in promoted else None})
for filename in ('glyph-atlas.png', 'pieces.json', 'shape-profiles.json', 'lettering.py', 'lettering-evidence.json'):
    relative = source.relative_to(root) / filename
    current, prior = (root / relative).read_bytes(), (baseline / relative).read_bytes()
    assert (json.loads(current) == json.loads(prior) if filename.endswith('.json') else current == prior), filename + ': lettering/source changed'
result = {'ok': True, 'scope': 'Color-only comparison against the approved lettering output; authored alpha and effective color are checked independently by verify.mjs.', 'inkPalette': json.loads((source / 'ink-palette.json').read_text()), 'promoted': len(promoted), 'normal': len(pieces) - len(promoted), 'authoredAtlasSha256': hashlib.sha256((source / 'glyph-atlas.png').read_bytes()).hexdigest(), 'pieces': reports}
(source / 'ink-integrity.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps({'ok': True, 'pieces': len(reports), 'promoted': len(promoted), 'normal': len(pieces)-len(promoted)}))
