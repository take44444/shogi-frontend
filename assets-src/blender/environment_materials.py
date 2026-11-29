"""Deterministic intrinsic wood PBR maps and physical UVs for the studio."""

import math
from pathlib import Path
import struct
import tempfile
import zlib

import bpy
import numpy as np


CM = 9.6 / 33
ENVIRONMENT_MATERIALS = {
    'Shogi_Warm_Wood': {'color': (0.77, 0.58, 0.33), 'roughness': 0.46, 'seed': 3},
    'Shogi_Dark_Wood': {'color': (0.34, 0.21, 0.13), 'roughness': 0.37, 'seed': 11},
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
    u, v = np.meshgrid(np.arange(512) / 512, np.arange(1024) / 1024)
    phase = recipe['seed'] * 0.63
    bend = 0.011 * np.sin(math.tau * v + phase) + 0.004 * np.sin(math.tau * (3 * v + u))
    grain = np.sin(math.tau * (21 * (u + bend)) + 0.5 * np.sin(math.tau * (3 * u + v)))
    fibers = np.sin(math.tau * (83 * (u + bend) + 2 * v))
    broad = np.sin(math.tau * (3 * u + 0.16 * np.sin(math.tau * v) + phase))
    pores = np.maximum(0, fibers) ** 12 * (0.5 + 0.5 * np.sin(math.tau * (7 * v + u)))
    variation = 0.025 * grain + 0.009 * fibers + 0.014 * broad - 0.018 * pores
    color = np.clip(np.array(recipe['color'])[None, None, :] * (1 + variation[:, :, None]), 0, 1)
    roughness = np.clip(recipe['roughness'] + grain * 0.022 + pores * 0.035, 0, 1)
    height = 0.00018 * grain + 0.00006 * fibers - 0.00006 * pores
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
            png(path, np.rint(values * 255).astype(np.uint8))
            image = bpy.data.images.load(str(path), check_existing=False)
            image.name = image_name
            image.colorspace_settings.name = 'sRGB' if role == 'Color' else 'Non-Color'
            image.pack()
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
    return updated


if __name__ == '__main__':
    print(apply_environment_materials(bpy.context.scene))
