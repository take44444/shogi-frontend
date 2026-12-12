import math
from pathlib import Path
import struct
import tempfile
import zlib
import runpy

import bpy
import numpy as np


if Path(__file__).is_file():
    transform_rgb8 = runpy.run_path(str(Path(__file__).resolve().parent / "wood_chroma.py"))["transform_rgb8"]
else:
    transform_rgb8 = bpy.data.texts["wood_chroma.py"].as_module().transform_rgb8

CM = 9.6 / 33
ENVIRONMENT_MATERIALS = {
    'Shogi_Warm_Wood': {'color': (0.85, 0.61, 0.28), 'roughness': 0.46, 'seed': 3},
    'Shogi_Dark_Wood': {'color': (0.25, 0.105, 0.065), 'roughness': 0.37, 'seed': 11},
    'Shogi_Floor_Wood': {'color': (0.29, 0.18, 0.11), 'roughness': 0.53, 'seed': 23},
}
TILE_WIDTH = 6 * CM
TILE_LENGTH = 45 * CM


def png(path, pixels):
    height, width, _ = pixels.shape
    raw = b''.join(b'\0' + row.tobytes() for row in pixels)

    def chunk(kind, data):
        return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind + data))

    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0))
                     + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def wood_maps(recipe):
    rng = np.random.default_rng(recipe['seed'])
    frequencies_u = np.fft.rfftfreq(512)[None, :]
    frequencies_v = np.fft.fftfreq(1024)[:, None]

    def fibers(width, length):
        noise = rng.standard_normal((1024, 512))
        spectrum = np.fft.rfft2(noise)
        attenuation = np.exp(-2 * math.pi ** 2 * ((frequencies_u * width) ** 2
                                                 + (frequencies_v * length) ** 2))
        field = np.fft.irfft2(spectrum * attenuation, s=noise.shape)
        return field / field.std()

    grain = fibers(2.2, 110)
    broad = fibers(22, 230)
    fine = fibers(0.8, 24)
    variation = 0.008 * grain + 0.004 * broad + 0.002 * fine
    color = np.clip(np.array(recipe['color'])[None, None, :] * (1 + variation[:, :, None]), 0, 1)
    roughness = np.clip(recipe['roughness'] + grain * 0.014 + fine * 0.006, 0, 1)
    height = 0.000045 * grain + 0.000015 * fine
    dv, du = np.gradient(height, TILE_LENGTH / 1024, TILE_WIDTH / 512)
    normal = np.stack((-du, dv, np.ones_like(du)), axis=2)
    normal /= np.linalg.norm(normal, axis=2)[:, :, None]
    return {'Color': color, 'Roughness': np.repeat(roughness[:, :, None], 3, axis=2),
            'Normal': normal * 0.5 + 0.5}


def wood_material(name, recipe):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    shader = nodes.new('ShaderNodeBsdfPrincipled')
    shader.inputs['Metallic'].default_value = 0
    shader.inputs['Roughness'].default_value = recipe['roughness']
    output = nodes.new('ShaderNodeOutputMaterial')
    links.new(shader.outputs['BSDF'], output.inputs['Surface'])
    with tempfile.TemporaryDirectory(prefix='shogi-wood-') as directory:
        for role, values in wood_maps(recipe).items():
            image_name = name + '_' + role
            previous = bpy.data.images.get(image_name)
            if previous is not None:
                bpy.data.images.remove(previous)
            path = Path(directory) / (image_name + '.png')
            pixels = np.rint(values * 255).astype(np.uint8)
            if role == "Color":
                pixels = transform_rgb8(pixels, name)
            png(path, pixels)
            image = bpy.data.images.load(str(path), check_existing=False)
            image.name = image_name
            image.colorspace_settings.name = 'sRGB' if role == 'Color' else 'Non-Color'
            image.pack()
            image.filepath_raw = "//" + image_name + ".png"
            texture = nodes.new('ShaderNodeTexImage')
            texture.image = image
            texture.extension = 'REPEAT'
            texture.label = role
            if role == 'Normal':
                normal = nodes.new('ShaderNodeNormalMap')
                links.new(texture.outputs['Color'], normal.inputs['Color'])
                links.new(normal.outputs['Normal'], shader.inputs['Normal'])
            else:
                links.new(texture.outputs['Color'], shader.inputs['Base Color' if role == 'Color' else role])
    mat.diffuse_color = (*recipe['color'], 1)
    mat['wood_tile_cm'] = (6, 45)
    return mat


def grain_axis(obj):
    if 'Leg_' in obj.name or 'Foot_' in obj.name:
        return 2
    if 'Apron_' in obj.name or 'Stretcher_' in obj.name:
        return 1 if obj.name.endswith(('Left', 'Right')) else 0
    return 1


def wood_uvs(obj):
    mesh = obj.data
    uv = mesh.uv_layers.get('Wood_Physical') or mesh.uv_layers.new(name='Wood_Physical')
    mesh.uv_layers.active = uv
    grain = grain_axis(obj)
    offset = (obj.location.x * 0.173 + obj.location.y * 0.097) if obj.name.startswith('Floor_') else 0
    for face in mesh.polygons:
        normal_axis = max(range(3), key=lambda axis: abs(face.normal[axis]))
        axes = [axis for axis in range(3) if axis != normal_axis]
        along = grain if grain in axes else axes[1]
        across = next(axis for axis in axes if axis != along)
        for loop_index in face.loop_indices:
            vertex = mesh.vertices[mesh.loops[loop_index].vertex_index].co
            if obj.name == 'Board_Blockout' and normal_axis == grain:
                uv.data[loop_index].uv = (vertex[2] * obj.scale[2] / (TILE_WIDTH * 4),
                                         vertex[0] * obj.scale[0] / TILE_LENGTH)
            else:
                uv.data[loop_index].uv = (vertex[across] * obj.scale[across] / TILE_WIDTH + offset,
                                         vertex[along] * obj.scale[along] / TILE_LENGTH + offset)
    uv.active_render = True


def apply_environment_materials(scene):
    """Update board, feet, stand wood and floor only; retain gold, ink and pieces."""
    materials = {name: wood_material(name, recipe) for name, recipe in ENVIRONMENT_MATERIALS.items()}
    updated = []
    for obj in scene.objects:
        if obj.type != 'MESH':
            continue
        if obj.name == 'Board_Blockout' or obj.name.startswith('Board_Foot_Blockout'):
            name = 'Shogi_Warm_Wood'
        elif obj.name.startswith('Stand_') and not obj.name.endswith('Gold_Edge'):
            name = 'Shogi_Dark_Wood'
        elif obj.name.startswith('Floor_'):
            name = 'Shogi_Floor_Wood'
        else:
            continue
        obj.data.materials.clear()
        obj.data.materials.append(materials[name])
        wood_uvs(obj)
        updated.append(obj.name)
    if Path(__file__).is_file():
        for filename in ("environment_materials.py", "wood_chroma.py"):
            existing = bpy.data.texts.get(filename)
            if existing:
                bpy.data.texts.remove(existing)
            text = bpy.data.texts.load(str(Path(__file__).resolve().with_name(filename)))
            text.filepath = "//" + filename
            text.use_fake_user = True
    return updated


if __name__ == '__main__':
    print(apply_environment_materials(bpy.context.scene))
