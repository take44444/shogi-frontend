import json
from pathlib import Path
import runpy

import bpy

ROOT = Path(__file__).resolve().parent
environment = runpy.run_path(str(ROOT / 'environment_materials.py'))
wood_material = environment['wood_material']
ENVIRONMENT_MATERIALS = environment['ENVIRONMENT_MATERIALS']


def sync_text(path, relative):
    existing = bpy.data.texts.get(path.name)
    if existing:
        bpy.data.texts.remove(existing)
    text = bpy.data.texts.load(str(path))
    text.filepath = relative
    text.use_fake_user = True


def rebake_wood():
    source = Path(bpy.data.filepath)
    if source.name == 'terrace.blend':
        floor = wood_material('Terrace_Polished_Rosewood', {'color': (.235, .083, .052), 'roughness': .38, 'seed': 67})
        shader = next(node for node in floor.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
        shader.inputs['Coat Weight'].default_value = .28
        shader.inputs['Coat Roughness'].default_value = .34
        bpy.context.window.scene = bpy.data.scenes['Terrace_Environment']
        for name in ('environment_materials.py', 'wood_chroma.py'):
            sync_text(ROOT / name, '//../' + name)
        sync_text(ROOT / 'terrace/generate.py', '//generate.py')
        bpy.ops.wm.save_as_mainfile(filepath=str(source), relative_remap=False)
        bpy.ops.export_scene.gltf(filepath=str(ROOT.parents[1] / 'public/models/environment/terrace.glb'),
                                  export_format='GLB', export_yup=True, export_cameras=False,
                                  export_lights=False, export_extras=True)
        return

    for name, recipe in ENVIRONMENT_MATERIALS.items():
        wood_material(name, recipe)
    if source.name == 'ichiji.blend':
        pieces_root = ROOT / 'pieces/ichiji'
        generator = runpy.run_path(str(pieces_root / 'generate.py'))
        manifest = json.loads((ROOT.parents[1] / 'public/models/pieces/ichiji/manifest.json').read_text())
        pieces = manifest['pieces']
        scene = bpy.data.scenes['Ichiji_Export']
        bpy.context.window.scene = scene
        pairs = {piece['id']: (scene.objects[piece['id']], scene.objects[piece['id']+'_Surface']) for piece in pieces}
        promoted = {piece['promotion'] for piece in pieces if piece['promotion']}
        palette = json.loads((pieces_root / "ink-palette.json").read_text())
        pigment = [int(palette["promoted"]["srgbHex"][i:i+2], 16) / 255 for i in (1, 3, 5)]
        generator['bake_materials'](pieces, pairs, manifest['shapeProfiles'], manifest['letteringFits'],
                                    bpy.data.images['Ichiji_Glyph_Atlas'], promoted, pigment)
        for piece in pieces:
            bpy.ops.object.select_all(action='DESELECT')
            for obj in pairs[piece['id']]:
                obj.select_set(True)
            bpy.context.view_layer.objects.active = pairs[piece['id']][0]
            bpy.ops.export_scene.gltf(filepath=str(ROOT.parents[1] / 'public/models/pieces/ichiji' / piece['exportFile']),
                                      export_format='GLB', use_selection=True, use_active_scene=True,
                                      export_yup=True, export_apply=True, export_extras=True,
                                      export_cameras=False, export_lights=False, export_animations=False,
                                      export_image_format='AUTO')
        for name in ('generate.py', 'surface.py', 'lettering.py', 'pieces.json', 'shape-profiles.json',
                     'ink-palette.json', 'README.md', 'surface-design.md', 'verify_blender.py'):
            sync_text(pieces_root / name, '//' + name)
        for name in ('environment_materials.py', 'wood_chroma.py'):
            sync_text(ROOT / name, '//../../' + name)
        bpy.context.window.scene = bpy.data.scenes['Ichiji_Closeup']
    elif source.name == 'shogi-assets.blend':
        bpy.context.window.scene = bpy.data.scenes['Shogi_Asset_Studio']
        runpy.run_path(str(ROOT / 'export_blockout.py'))['export_blockout']()
        for name in ('environment_materials.py', 'wood_chroma.py'):
            sync_text(ROOT / name, '//' + name)
    else:
        raise ValueError('Open the pristine studio, ichiji or terrace blend')
    bpy.ops.wm.save_as_mainfile(filepath=str(source), relative_remap=False)


if __name__ == '__main__':
    rebake_wood()
