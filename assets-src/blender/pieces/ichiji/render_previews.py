import hashlib
import json
from pathlib import Path
import runpy
import struct
import tempfile

import bpy
from mathutils import Vector


PREVIEW_LIGHTING = {
    'engine': 'CYCLES', 'samples': 32, 'denoise': True,
    'view_transform': 'AgX', 'look': 'None', 'exposure': 0.0,
    'world_color': (0.65, 0.67, 0.70), 'world_strength': 0.34,
    'lights': (
        {'name': 'Preview_Key', 'color': (1.0, 0.973, 0.94),
         'watts': 1900, 'position': (-6, -4, 10), 'size': 6},
        {'name': 'Preview_Fill', 'color': (0.88, 0.91, 1.0),
         'watts': 350, 'position': (4, -2, 10), 'size': 7},
    ),
}
PREVIEW_JOBS = {
    'game': {'scene': 'Ichiji_Game_Preview', 'camera': 'Camera_Game_Preview',
             'path': 'game-camera.png', 'size': (1600, 900), 'rig_scale': 1.0},
    'macro': {'scene': 'Ichiji_Macro', 'camera': 'Macro_Camera',
              'path': 'carved-macro.png', 'size': (1600, 1100), 'rig_scale': 0.32},
    'all': {'scene': 'Ichiji_Closeup', 'camera': 'Closeup_Camera',
            'path': 'all-pieces.png', 'size': (1800, 1350), 'rig_scale': 1.25},
}
DATA_COLLECTIONS = ('scenes', 'collections', 'objects', 'meshes', 'materials',
                    'images', 'worlds', 'cameras', 'lights', 'curves', 'texts',
                    'node_groups')


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def apply_lighting(scene, rig_scale):
    for obj in scene.objects:
        if obj.type == 'LIGHT':
            obj.hide_render = True
    world = bpy.data.worlds.new('Preview_Neutral_World')
    world.use_nodes = True
    world.node_tree.nodes.clear()
    background = world.node_tree.nodes.new('ShaderNodeBackground')
    output = world.node_tree.nodes.new('ShaderNodeOutputWorld')
    world.node_tree.links.new(background.outputs['Background'], output.inputs['Surface'])
    background.inputs['Color'].default_value = (*PREVIEW_LIGHTING['world_color'], 1)
    background.inputs['Strength'].default_value = PREVIEW_LIGHTING['world_strength']
    scene.world = world
    for recipe in PREVIEW_LIGHTING['lights']:
        light = bpy.data.lights.new(recipe['name'], 'AREA')
        light.energy = recipe['watts'] * rig_scale ** 2
        light.color = recipe['color']
        light.shape = 'DISK'
        light.size = recipe['size'] * rig_scale
        obj = bpy.data.objects.new(recipe['name'], light)
        scene.collection.objects.link(obj)
        obj.location = Vector(recipe['position']) * rig_scale
        obj.rotation_euler = (-obj.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.engine = PREVIEW_LIGHTING['engine']
    scene.cycles.samples = PREVIEW_LIGHTING['samples']
    scene.cycles.use_denoising = PREVIEW_LIGHTING['denoise']
    scene.view_settings.view_transform = PREVIEW_LIGHTING['view_transform']
    scene.view_settings.look = PREVIEW_LIGHTING['look']
    scene.view_settings.exposure = PREVIEW_LIGHTING['exposure']
    scene.view_settings.gamma = 1


def render_previews(root, jobs=('game', 'macro', 'all'), scale=1.0, output_root=None):
    """Append isolated scenes from root, render them, then remove imported data.

    Cycles watts, area lights and AgX are a native preview recipe. They do not
    numerically reproduce Three.js directional lights, RoomEnvironment or ACES.
    scale and output_root allow thumbnails without replacing final previews.
    """
    root = Path(root)
    if not root.is_absolute() or not 0 < scale <= 1:
        raise ValueError('Use an absolute repository root and 0 < scale <= 1')
    selected_jobs = [(name, PREVIEW_JOBS[name]) for name in jobs]
    piece_root = root / 'assets-src' / 'blender' / 'pieces' / 'ichiji'
    source = piece_root / 'ichiji.blend'
    material_script = root / 'assets-src' / 'blender' / 'environment_materials.py'
    output_root = Path(output_root) if output_root else piece_root
    output_root.mkdir(parents=True, exist_ok=True)
    collections = [getattr(bpy.data, name) for name in DATA_COLLECTIONS]
    originals = {item for collection in collections for item in collection}
    names = {item: item.name for item in originals}
    windows = [(window, window.scene, window.view_layer) for window in bpy.context.window_manager.windows]
    selected = list(bpy.context.selected_objects)
    active = bpy.context.view_layer.objects.active
    filepath = bpy.data.filepath
    dirty = bpy.data.is_dirty
    render_result = next((image for image in bpy.data.images if image.type == 'RENDER_RESULT'), None)
    render_slot = render_result.render_slots.active_index if render_result else None
    evidence = {
        'blender': bpy.app.version_string,
        'source_sha256': sha256(source),
        'environment_materials_sha256': sha256(material_script),
        'game_lighting_sha256': sha256(root / 'src' / 'game-lighting.js'),
        'recipe': PREVIEW_LIGHTING,
        'comparison': 'Native Cycles/AgX recipe; no numerical or pixel equivalence to Three.js/RoomEnvironment/ACES.',
        'jobs': {},
    }
    try:
        for index, item in enumerate(originals):
            item.name = '__PREVIEW_KEEP_' + str(index)
        with bpy.data.libraries.load(str(source), link=False) as (available, loaded):
            scene_names = [job['scene'] for _, job in selected_jobs]
            if not set(scene_names).issubset(available.scenes):
                raise ValueError('Saved source is missing a requested preview scene')
            loaded.scenes = scene_names
        scenes = {scene.name: scene for scene in loaded.scenes}
        materials = runpy.run_path(str(material_script))
        if render_result:
            render_result.render_slots.active_index = len(render_result.render_slots) - 1
        for name, job in selected_jobs:
            scene = scenes[job['scene']]
            scene.camera = scene.objects[job['camera']]
            updated = materials['apply_environment_materials'](scene) if name == 'game' else []
            apply_lighting(scene, job['rig_scale'])
            scene.render.resolution_x, scene.render.resolution_y = [round(size * scale) for size in job['size']]
            scene.render.resolution_percentage = 100
            scene.render.image_settings.file_format = 'PNG'
            scene.render.image_settings.color_mode = 'RGBA'
            scene.render.image_settings.color_depth = '8'
            scene.render.film_transparent = False
            target = output_root / job['path']
            with tempfile.TemporaryDirectory(dir=output_root, prefix='.preview-') as directory:
                fresh = Path(directory) / job['path']
                scene.render.filepath = str(fresh)
                status = bpy.ops.render.render(write_still=True, scene=scene.name)
                if status != {'FINISHED'}:
                    raise RuntimeError('Render did not finish: ' + str(status))
                data = fresh.read_bytes()
                dimensions = struct.unpack('!II', data[16:24])
                expected = (scene.render.resolution_x, scene.render.resolution_y)
                if data[:8] != b'\x89PNG\r\n\x1a\n' or dimensions != expected:
                    raise RuntimeError('Render output does not match requested PNG dimensions')
                fresh.replace(target)
            evidence['jobs'][name] = {
                **job, 'actual_size': dimensions, 'bytes': len(data),
                'sha256': hashlib.sha256(data).hexdigest(),
                'environment_meshes_updated': updated,
                'mesh_objects': sum(obj.type == 'MESH' for obj in scene.objects),
            }
    finally:
        for window, scene, view_layer in windows:
            window.scene = scene
            window.view_layer = view_layer
        imported = {item for collection in collections for item in collection} - originals
        bpy.data.batch_remove(ids=imported)
        for item, name in names.items():
            item.name = name
        for obj in bpy.context.view_layer.objects:
            obj.select_set(obj in selected)
        bpy.context.view_layer.objects.active = active
        if render_result:
            render_result.render_slots.active_index = render_slot
        assert {item for collection in collections for item in collection} == originals
        assert all(item.name == name for item, name in names.items())
        assert bpy.data.filepath == filepath
        assert bpy.data.is_dirty == dirty
    evidence['preserved'] = {'filepath': filepath, 'scene': bpy.context.scene.name,
                             'dirty': bpy.data.is_dirty, 'original_datablocks': len(originals)}
    (output_root / 'render-evidence.json').write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8', newline='\n')
    return evidence


if __name__ == '__main__':
    render_previews(PREVIEW_ROOT)
