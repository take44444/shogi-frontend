import hashlib
import json
from pathlib import Path
import runpy
import struct
import tempfile

import bpy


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


def render_previews(root, jobs=('game', 'macro', 'all'), scale=1.0, output_root=None):
    """Append isolated scenes from root, render them, then remove imported data.

    Preview scenes use the shared native Cycles/AgX lighting policy.
    scale and output_root allow thumbnails without replacing final previews.
    """
    root = Path(root)
    if not root.is_absolute() or not 0 < scale <= 1:
        raise ValueError('Use an absolute repository root and 0 < scale <= 1')
    selected_jobs = [(name, PREVIEW_JOBS[name]) for name in jobs]
    piece_root = root / 'assets-src' / 'blender' / 'pieces' / 'ichiji'
    source = piece_root / 'ichiji.blend'
    material_script = root / 'assets-src' / 'blender' / 'environment_materials.py'
    lighting_script = material_script.with_name('preview_lighting.py')
    lighting = runpy.run_path(str(lighting_script))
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
        'preview_lighting_sha256': sha256(lighting_script),
        'recipe': lighting['PREVIEW_LIGHTING'],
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
            lighting['apply_preview_lighting'](scene, job['rig_scale'])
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
    evidence_root = root / 'test-results' / 'native-previews'
    evidence_root.mkdir(parents=True, exist_ok=True)
    (evidence_root / 'render-evidence.json').write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8', newline='\n')
    return evidence


if __name__ == '__main__':
    render_previews(PREVIEW_ROOT)
