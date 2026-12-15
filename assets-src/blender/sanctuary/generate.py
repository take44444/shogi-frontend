from math import ceil, cos, hypot, sin, tau
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
TIERS = ((4.50, .30), (3.58, .20), (2.66, .20), (1.74, .20))
OPENING = (-.45, .85, 5.50)
ENTRANCE_Y = -23.0
CHAMBER_FRONT_Y = -10.7
RNG = Random(31846)


def stone_texture(asset, map_name, resolution, extension, color_space):
    path = HERE / 'textures' / f'{asset}_{map_name}_{resolution}.{extension}'
    existing = bpy.data.images.get(path.name)
    if existing is not None:
        return existing
    image = bpy.data.images.load(str(path))
    image.colorspace_settings.name = color_space
    image.pack()
    image.filepath = f'//textures/{path.name}'
    image.packed_files[0].filepath = image.filepath
    return image


def stone_color(asset):
    name = f'{asset}_gray_2k.jpg'
    existing = bpy.data.images.get(name)
    if existing is not None:
        return existing

    source = bpy.data.images.load(str(HERE / 'textures' / f'{asset}_diff_2k.jpg'))
    width, height = source.size
    pixels = np.empty((height, width, 4), dtype=np.float32)
    source.pixels.foreach_get(pixels.ravel())
    pixels[:, :, :3] = (pixels[:, :, :3] @ np.array([.2126, .7152, .0722], dtype=np.float32))[:, :, None]
    bpy.data.images.remove(source)

    grayscale = bpy.data.images.new(name, width=width, height=height, alpha=False)
    grayscale.colorspace_settings.name = 'sRGB'
    grayscale.pixels.foreach_set(pixels.ravel())
    grayscale.file_format = 'JPEG'
    with TemporaryDirectory() as directory:
        path = Path(directory) / name
        grayscale.save(filepath=str(path), quality=92, save_copy=True)
        bpy.data.images.remove(grayscale)
        image = bpy.data.images.load(str(path))
        image.pack()
        image.filepath = f'//textures/{name}'
        image.packed_files[0].filepath = image.filepath
    return image


def material(name, asset, occlusion_group, *, normal_strength, brightness=None):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    tree = result.node_tree
    shader = tree.nodes.get('Principled BSDF')
    shader.inputs['Specular IOR Level'].default_value = .30
    color = tree.nodes.new('ShaderNodeTexImage')
    color.image = stone_color(asset)
    color.location = (-720, 300)
    base = color.outputs['Color']
    if brightness is not None:
        multiply = tree.nodes.new('ShaderNodeMix')
        multiply.data_type = 'RGBA'
        multiply.blend_type = 'MULTIPLY'
        multiply.location = (-400, 300)
        multiply.inputs[0].default_value = 1
        multiply.inputs[7].default_value = (brightness, brightness, brightness, 1)
        tree.links.new(base, multiply.inputs[6])
        base = multiply.outputs[2]
    tree.links.new(base, shader.inputs['Base Color'])

    detail = tree.nodes.new('ShaderNodeTexImage')
    detail.image = stone_texture(asset, 'nor_gl', '1k', 'png', 'Non-Color')
    detail.location = (-720, -20)
    normal = tree.nodes.new('ShaderNodeNormalMap')
    normal.location = (-400, -20)
    normal.inputs['Strength'].default_value = normal_strength
    tree.links.new(detail.outputs['Color'], normal.inputs['Color'])
    tree.links.new(normal.outputs['Normal'], shader.inputs['Normal'])

    arm = tree.nodes.new('ShaderNodeTexImage')
    arm.image = stone_texture(asset, 'arm', '1k', 'png', 'Non-Color')
    arm.location = (-720, -350)
    channels = tree.nodes.new('ShaderNodeSeparateColor')
    channels.location = (-400, -350)
    occlusion = tree.nodes.new('ShaderNodeGroup')
    occlusion.node_tree = occlusion_group
    occlusion.location = (0, -350)
    tree.links.new(arm.outputs['Color'], channels.inputs['Color'])
    tree.links.new(channels.outputs['Red'], occlusion.inputs['Occlusion'])
    tree.links.new(channels.outputs['Green'], shader.inputs['Roughness'])
    tree.links.new(channels.outputs['Blue'], shader.inputs['Metallic'])
    return result


class Mesh:
    def __init__(self):
        self.positions = []
        self.faces = []
        self.face_materials = []

    def append(self, vertices, faces, materials=None):
        start = len(self.positions)
        self.positions.extend(vertices)
        self.faces.extend(tuple(start + i for i in face) for face in faces)
        self.face_materials.extend(materials if materials is not None else [0] * len(faces))

    def object(self, name, collection, stone, period, *, smooth=False, fracture=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.positions, [], self.faces)
        mesh.materials.append(stone)
        if fracture is not None:
            mesh.materials.append(fracture)
            mesh.polygons.foreach_set('material_index', self.face_materials)
        mesh.update()
        editable = bmesh.new()
        editable.from_mesh(mesh)
        bmesh.ops.triangulate(editable, faces=list(editable.faces))
        editable.to_mesh(mesh)
        editable.free()
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        uv = mesh.uv_layers.new(name='Stone projection')
        for polygon in mesh.polygons:
            polygon.use_smooth = smooth
            axis = max(range(3), key=lambda i: abs(polygon.normal[i]))
            for loop_index in polygon.loop_indices:
                x, y, z = mesh.vertices[mesh.loops[loop_index].vertex_index].co
                if axis == 2:
                    u, v = x, -y if polygon.normal.z < 0 else y
                elif axis == 0:
                    u, v = (-y if polygon.normal.x < 0 else y), z
                else:
                    u, v = (x if polygon.normal.y < 0 else -x), z
                uv.data[loop_index].uv = (u / period, v / period)
        return obj


def ring_faces(count, rings):
    return [(ring * count + i, ring * count + (i + 1) % count,
             (ring + 1) * count + (i + 1) % count, (ring + 1) * count + i)
            for ring in range(rings - 1) for i in range(count)]


def chipped_square(side_x, side_y, spacing, cut):
    points = [(-side_x / 2 + cut, -side_y / 2), (side_x / 2 - cut, -side_y / 2),
              (side_x / 2, -side_y / 2 + cut), (side_x / 2, side_y / 2 - cut),
              (side_x / 2 - cut, side_y / 2), (-side_x / 2 + cut, side_y / 2),
              (-side_x / 2, side_y / 2 - cut), (-side_x / 2, -side_y / 2 + cut)]
    outline = []
    for (a, b), (c, d) in zip(points, points[1:] + points[:1]):
        length = hypot(c - a, d - b)
        count = max(1, ceil(length / spacing))
        for i in range(count):
            t = (i + RNG.uniform(-.20, .20)) / count if i else 0
            chip = RNG.uniform(.0, cut * .45) if i else 0
            outline.append((a + (c - a) * t - (d - b) * chip / length,
                            b + (d - b) * t + (c - a) * chip / length))
    return outline


def slab(mesh, center, dimensions, chip, *, leveled=False, rotation=(0, 0, 0), fracture=0, planar_top=False):
    width, length, height = dimensions
    outline = chipped_square(width, length, max(.055, min(width, length) * .11), chip)
    count = len(outline)
    positions = []
    for profile, height_factor in ((.98, 0), (1, .21), (.985, .71), (.968, .94), (.885, 1)):
        for x, y in outline:
            jitter = RNG.uniform(-chip * .3, chip * .2)
            inset = min(1, profile + jitter / max(width, length))
            if height_factor in (0, 1):
                z = height * height_factor
            else:
                z = min(height - .001, height * (height_factor + RNG.uniform(-.07, .07)))
            if height_factor == 1 and not leveled:
                wear = RNG.uniform(0, min(.045, height * .12))
                if planar_top:
                    inset -= wear / max(width, length)
                else:
                    z -= wear
            corner = min(x / width + .5, .5 - y / length)
            loss = fracture * max(0, (corner - .53) / .47) * (.22 + .78 * height_factor)
            surface_z = z if planar_top and height_factor == 1 else z - loss * .56
            positions.append((x * inset - loss * .65, y * inset + loss, surface_z))
    faces = ring_faces(count, 5) + [tuple(reversed(range(count)))]
    if planar_top:
        faces.append(tuple(range(4 * count, 5 * count)))
    else:
        positions.append((0, 0, height))
        for i in range(count):
            faces.append((4 * count + i, 4 * count + (i + 1) % count, len(positions) - 1))
    if leveled:
        low_x, high_x = min(p[0] for p in positions), max(p[0] for p in positions)
        low_y, high_y = min(p[1] for p in positions), max(p[1] for p in positions)
        positions = [((x - low_x) * width / (high_x - low_x) - width / 2,
                      (y - low_y) * length / (high_y - low_y) - length / 2, z)
                     for x, y, z in positions]
    transform = Euler(rotation).to_matrix()
    places = [transform @ Vector(point) for point in positions]
    lowest = min(p.z for p in places)
    x, y, z = center
    mesh.append([(x + p.x, y + p.y, z + p.z - lowest) for p in places], faces)


def area(points):
    return sum(a * d - c * b for (a, b), (c, d) in zip(points, points[1:] + points[:1])) / 2


def clip(points, nx, ny, d):
    clipped = []
    for a, b in zip(points, points[1:] + points[:1]):
        da, db = nx * a[0] + ny * a[1] - d, nx * b[0] + ny * b[1] - d
        if da <= 0:
            clipped.append(a)
        if (da < 0 < db) or (db < 0 < da):
            t = da / (da - db)
            clipped.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return clipped


def fractures(points, depth=0):
    surface = area(points)
    if depth >= 9 or surface < RNG.uniform(.72, 2.75):
        return [points]
    x_span = max(p[0] for p in points) - min(p[0] for p in points)
    y_span = max(p[1] for p in points) - min(p[1] for p in points)
    angle = (0 if x_span > y_span else tau / 4) + RNG.uniform(-.62, .62)
    nx, ny = cos(angle), sin(angle)
    projections = [nx * x + ny * y for x, y in points]
    split = min(projections) + RNG.uniform(.32, .64) * (max(projections) - min(projections))
    halves = clip(points, nx, ny, split), clip(points, -nx, -ny, -split)
    if min(area(part) for part in halves) < .25:
        return [points]
    return [fragment for part in halves for fragment in fractures(part, depth + 1)]


def floor_fragment(mesh, corners):
    center_x = sum(x for x, _ in corners) / len(corners)
    center_y = sum(y for _, y in corners) / len(corners)
    z = RNG.uniform(-.028, -.003)

    def warp(x, y):
        return (x + .073 * sin(2.6 * x + 1.7 * y) + .030 * sin(7.6 * y),
                y + .069 * sin(1.8 * y - 2.2 * x) + .026 * sin(8.5 * x))

    tops = []
    for (a, b), (c, d) in zip(corners, corners[1:] + corners[:1]):
        edge_length = hypot(c - a, d - b)
        segments = max(1, ceil(edge_length / .31))
        for i in range(segments):
            t = i / segments
            x, y = a + (c - a) * t, b + (d - b) * t
            inset = RNG.uniform(.012, .030)
            radius = max(hypot(x - center_x, y - center_y), .15)
            x, y = warp(x + (center_x - x) * inset / radius, y + (center_y - y) * inset / radius)
            tops.append((x, y, z - RNG.uniform(0, .014)))
    n = len(tops)
    faces = ring_faces(n, 2)
    faces += [(n + i, n + (i + 1) % n, 2 * n) for i in range(n)]
    mesh.append([(x, y, h - .13) for x, y, h in tops] + tops + [(*warp(center_x, center_y), z)], faces)


def rock(mesh, center, dimensions, rotation, sides=8):
    width, length, height = dimensions
    angles = [(i + RNG.uniform(-.27, .27)) * tau / sides for i in range(sides)]
    outline = [(cos(a) * RNG.uniform(.77, 1.12), sin(a) * RNG.uniform(.77, 1.12)) for a in angles]
    vertices = []
    for radius, level in ((.73, 0), (.99, .31), (.83, .69), (.57, .92)):
        offset_x, offset_y = RNG.uniform(-.15, .15), RNG.uniform(-.15, .15)
        for u, v in outline:
            vertices.append(((u * radius * RNG.uniform(.92, 1.09) + offset_x) * width / 2,
                             (v * radius * RNG.uniform(.90, 1.10) + offset_y) * length / 2,
                             (level + RNG.uniform(-.071, .071) - .5) * height))
    n = len(vertices)
    vertices.append((RNG.uniform(-.11, .11) * width, RNG.uniform(-.11, .11) * length, height / 2))
    faces = ring_faces(sides, 4)
    faces += [(3 * sides + i, 3 * sides + (i + 1) % sides, n) for i in range(sides)]
    faces.append(tuple(reversed(range(sides))))
    transform = Euler(rotation).to_matrix()
    places = [transform @ Vector(vertex) for vertex in vertices]
    bottom = min(p.z for p in places)
    x, y, z = center
    mesh.append([(x + p.x, y + p.y, z + p.z - bottom) for p in places], faces)


def roof_stone(mesh, corners, broken_sides, z, height):
    outline = []
    for side, ((ax, ay), (bx, by)) in enumerate(zip(corners, corners[1:] + corners[:1])):
        length = hypot(bx - ax, by - ay)
        if length < .001:
            continue
        segments = max(2, ceil(length / .30))
        ux, uy = -(by - ay) / length, (bx - ax) / length
        for i in range(segments):
            t = (i + RNG.uniform(-.19, .19)) / segments if i else 0
            broken = side in broken_sides
            chip = RNG.uniform(.022, .22) if broken else RNG.uniform(0, .019)
            outline.append((ax + (bx - ax) * t, ay + (by - ay) * t, ux, uy, chip, broken))

    vertices = []
    for level, inset in ((0, .025), (.15, .008), (.44, -.008), (.76, .011), (1, .029)):
        for x, y, ux, uy, chip, broken in outline:
            if broken:
                wear = inset + chip * RNG.uniform(.40, 1.26)
                lift = RNG.uniform(-.045, .045)
            else:
                wear = inset + chip if level != .44 else inset
                lift = RNG.uniform(-.012, .012)
            vertices.append((x + ux * wear, y + uy * wear, z + level * height + lift))

    count = len(outline)
    faces = ring_faces(count, 5)
    materials = [int(point[-1]) for point in outline] * 4
    faces.extend((tuple(reversed(range(count))), tuple(range(4 * count, 5 * count))))
    mesh.append(vertices, faces, materials + [0, 0])


def roof_course(mesh, south, north, voids, z, height, length, south_damage=(), north_damage=()):
    edges = [((-8.55, -8.55), False)]
    for left, right in voids:
        edges.extend(((left, True), (right, True)))
    edges.append(((8.55, 8.55), False))
    for (left, broken_left), (right, broken_right) in zip(edges[::2], edges[1::2]):
        joints = [(left, broken_left)]
        x = max(left) + RNG.uniform(.56, 1.0) * length
        while x < min(right) - .35:
            joints.append(((x, x), False))
            x += RNG.uniform(.78, 1.15) * length
        joints.append((right, broken_right))
        for ((southwest, northwest), left_cut), ((southeast, northeast), right_cut) in zip(joints, joints[1:]):
            broken = set()
            if left_cut:
                broken.add(3)
            if right_cut:
                broken.add(1)
            if any(lo < (southwest + southeast) / 2 < hi for lo, hi in south_damage):
                broken.add(0)
            if any(lo < (northwest + northeast) / 2 < hi for lo, hi in north_damage):
                broken.add(2)
            corners = [(southwest, south), (southeast, south), (northeast, north), (northwest, north)]
            roof_stone(mesh, corners, broken, z + RNG.uniform(-.017, .017), height)


def roof(mesh):
    courses = (
        (-10.9, ()),
        (-8.9, ()),
        (-6.8, ()),
        (-4.75, (((.47, -1.91), (1.84, 1.83)),)),
        (-2.15, (((-1.90, -2.64), (1.84, 2.21)),)),
        (.50, (((-4.83, -5.86), (-3.93, -4.52)),
                ((-2.64, -2.49), (2.20, 1.66)),
                ((4.58, 4.60), (5.49, 5.95)))),
        (2.55, (((-5.94, -6.37), (-4.60, -5.18)),
                ((-2.53, -3.02), (1.68, .97)),
                ((4.68, 4.76), (5.92, 6.22)))),
        (4.45, (((-6.34, -6.51), (-5.23, -5.87)),
                ((-2.96, -2.01), (1.09, -.07)),
                ((4.80, 5.13), (6.24, 6.11)))),
        (6.35, ()),
        (7.70, ()),
        (9.70, ()),
        (10.80, ()),
    )
    for i, ((south, voids), (north, next_voids)) in enumerate(zip(courses, courses[1:])):
        previous_voids = courses[i - 1][1] if i else ()
        south_damage = tuple((left[1], right[1]) for left, right in previous_voids)
        north_damage = tuple((left[0], right[0]) for left, right in next_voids)
        roof_course(mesh, south, north, voids, 5.37, .55, 2.26, south_damage, north_damage)

    lintels = (
        (-4.75, (((.62, .17), (1.68, 1.93)),)),
        (-2.15, (((-1.61, -2.16), (1.89, 2.02)),)),
        (.50, (((-4.57, -5.02), (-3.89, -4.02)),
               ((-2.56, -2.67), (2.18, 2.13)),
               ((4.60, 4.66), (5.41, 5.58)))),
        (2.55, (((-5.80, -6.04), (-4.51, -4.67)),
                ((-2.51, -2.60), (1.81, 1.61)),
                ((4.56, 4.71), (5.93, 6.06)))),
        (4.45, (((-6.34, -6.36), (-5.12, -5.28)),
                ((-2.95, -2.94), (1.17, .92)),
                ((4.82, 4.86), (6.15, 6.11)))),
        (7.70, ()),
    )
    for y, voids in lintels:
        roof_course(mesh, y - .34, y + .34, voids, 5.01, .48, 3.00)


def walls(mesh):
    count = 49
    angles = [(-.08 + i / (count - 1) * 3.6) + RNG.uniform(-.021, .021) for i in range(count)]
    elevations = (-.48, .24, .71, 1.17, 1.74, 2.15, 2.22, 2.74, 3.13, 3.26, 3.89, 4.37, 4.42, 5.62)
    ridges = (0, -.1, -.38, -.07, .07, -.13, -.41, -.19, .14, -.38, .08, -.36, -.57, -.50)
    offsets = [RNG.uniform(-.67, .60) for _ in angles]
    vertices = []
    for height, ridge in zip(elevations, ridges):
        for a, offset in zip(angles, offsets):
            radius = 7.95 + offset + ridge + RNG.uniform(-.12, .13)
            vertices.append((radius * cos(a), radius * 1.12 * sin(a) + .7,
                             height + RNG.uniform(-.09, .09) + .19 * cos(2 * a)))
    faces = []
    for layer in range(len(elevations) - 1):
        for i in range(count - 1):
            a = layer * count + i
            faces.extend(((a, a + count, a + count + 1), (a, a + count + 1, a + 1)))

    approach_rng = Random(63145)
    for edge, side in ((0, 1), (count - 1, -1)):
        previous = list(range(edge, len(elevations) * count, count))
        profile = [vertices[i] for i in previous]
        base_x = profile[0][0]
        for progress in (.10, .22, .35, .47, .59, .72, .85, 1.0):
            next_column = list(range(len(vertices), len(vertices) + len(profile)))
            drift = (side * 7.45 - base_x) * progress + approach_rng.uniform(-.34, .34)
            for x, y, z in profile:
                vertices.append((x + drift + approach_rng.uniform(-.19, .19),
                                 y + (ENTRANCE_Y - y) * progress,
                                 z + approach_rng.uniform(-.045, .045)))
            left, right = (next_column, previous) if side == 1 else (previous, next_column)
            for low_left, high_left, low_right, high_right in zip(left, left[1:], right, right[1:]):
                faces.extend(((low_left, high_left, high_right), (low_left, high_right, low_right)))
            previous = next_column
    mesh.append(vertices, faces)


def column(mesh, x, y, height, width, yaw):
    slab(mesh, (x, y, -.04), (width * 1.41, width * 1.43, .19), .068, rotation=(0, 0, yaw))
    slab(mesh, (x, y, .14), (width * 1.22, width * 1.24, .17), .056, rotation=(0, 0, yaw))
    z = .30
    shaft = height - .65
    blocks = ceil(shaft / .70)
    for i in range(blocks):
        h = shaft / blocks
        dimensions = width * RNG.uniform(.87, 1.025), width * RNG.uniform(.93, 1.06), h
        fracture = width * (.34 if i in (1, blocks - 2) else .055)
        chip = .09 if i in (0, blocks - 1) else .064
        slab(mesh, (x + RNG.uniform(-.055, .055), y + RNG.uniform(-.046, .046), z),
             dimensions, chip, rotation=(RNG.uniform(-.048, .046), RNG.uniform(-.048, .051), yaw),
             fracture=fracture)
        z += h - .012
    slab(mesh, (x, y, z), (width * 1.10, width * 1.14, .17), .07, rotation=(0, 0, yaw))
    slab(mesh, (x, y, z + .15), (width * 1.28, width * 1.30, .25), .09, rotation=(0, 0, yaw))


def drift(mesh, x, y, rx, ry, height, turn):
    n = 26
    angles = [(i + RNG.uniform(-.28, .28)) * tau / n for i in range(n)]
    radius = [RNG.uniform(.64, 1.23) for _ in angles]
    vertices = []
    for scale, depth in ((.13, 1), (.43, .67), (.79, .21), (1, 0)):
        for a, r in zip(angles, radius):
            u, v = scale * r * rx * cos(a), scale * r * ry * sin(a)
            vertices.append((x + u * cos(turn) - v * sin(turn), y + v * cos(turn) + u * sin(turn),
                             -.035 + height * depth * RNG.uniform(.85, 1.17)))
    faces = [tuple(range(n))]
    faces += [tuple(reversed(face)) for face in ring_faces(n, 4)]
    mesh.append(vertices, faces)


def rubble(fallen, fragments, sand):
    for x, y, w, l, h, rx, ry, yaw in (
        (-4.21, -4.32, 1.12, 2.40, .58, .08, -.19, -.67),
        (4.62, -2.51, 1.50, 2.14, .51, -.17, .14, .65),
        (-3.52, 1.55, .80, 3.03, .86, -.46, .12, -.45),
        (4.03, 2.78, 1.03, 3.37, .47, .28, -.21, 1.01),
        (-.82, 5.27, 2.63, 1.94, .62, .05, -.22, -.21),
        (-5.26, 4.64, 1.38, 2.57, .70, .20, -.26, .17),
        (5.94, 4.72, 2.25, 1.49, .58, -.18, .34, 1.01),
        (-2.19, 6.80, 1.70, 1.44, .61, .17, .28, .05),
    ):
        slab(fallen, (x, y, -.06), (w, l, h), .16, rotation=(rx, ry, yaw), planar_top=True)
    for x, y, rx, ry in (
        (-4.8, -4.6, 1.4, .8), (4.87, -3.05, 1.25, 1.35),
        (-4.44, -.05, 1.20, 1.65), (4.77, .15, 1.25, 1.9),
        (-4.40, 2.66, 1.6, 1.55), (4.11, 3.62, 2.0, 1.38),
        (-3.55, 5.65, 1.88, 1.88), (3.12, 5.9, 2.1, 1.8),
        (.21, 6.77, 1.90, 1.29), (-6.01, 6.1, 1.34, 1.43),
    ):
        drift(sand, x - .32, y - .19, rx * .91, ry * .67, RNG.uniform(.066, .17), RNG.uniform(-1, 1))
        for i in range(76):
            a = RNG.uniform(0, tau)
            r = RNG.random() ** .64
            px, py = x + cos(a) * r * rx, y + sin(a) * r * ry
            if max(abs(px), abs(py)) < 2.37:
                continue
            if i < 13:
                size, sides = RNG.uniform(.32, .66) * (1 - r * .3), 8
            else:
                size, sides = RNG.uniform(.033, .21) * (1 - r * .43), 6
            rock(fragments, (px, py, RNG.uniform(-.029, .009)), (size * RNG.uniform(.72, 1.29), size, size * RNG.uniform(.39, .85)),
                 (RNG.uniform(-.25, .25), RNG.uniform(-.27, .27), RNG.uniform(0, tau)), sides)
    for _ in range(170):
        x, y = RNG.uniform(-6.8, 6.8), RNG.uniform(-7, 8.1)
        if max(abs(x), abs(y)) < 2.36:
            continue
        size = RNG.uniform(.025, .108)
        rock(fragments, (x, y, -.027), (size, size * 1.24, size * .61),
             (0, 0, RNG.uniform(0, tau)), 5)

    for center, dimensions, rotation, chip in (
        ((-1.88, -1.31, -.030), (2.86, .72, .64), (-.065, -.325, .29), .15),
        ((1.95, -1.02, .280), (.37, 1.38, .36), (.055, .045, -.105), .11),
        ((-.93, 1.52, .479), (1.31, .35, .44), (-.045, .045, .058), .11),
        ((2.70, 1.23, -.039), (.79, 1.20, .51), (-.16, .17, -.42), .13),
    ):
        slab(fallen, center, dimensions, chip, rotation=rotation, fracture=.08, planar_top=True)

    for center, dimensions, rotation in (
        ((-2.63, -1.78, -.029), (.62, .47, .34), (.17, -.07, .43)),
        ((-1.95, -2.44, -.025), (.44, .53, .30), (-.14, .09, -.83)),
        ((-.50, -2.48, -.032), (.53, .40, .31), (.09, .11, .77)),
        ((.46, -1.95, .282), (.43, .29, .18), (-.13, .07, -.18)),
        ((.87, -1.50, .481), (.47, .26, .25), (.06, -.19, -.23)),
        ((1.00, -.52, .684), (.31, .43, .23), (.08, .015, -.23)),
        ((-1.48, .38, .483), (.25, .50, .31), (-.10, .16, .18)),
        ((-1.95, .55, .279), (.31, .44, .23), (.16, -.08, .31)),
        ((1.96, .48, .281), (.33, .59, .31), (-.19, .03, -.14)),
        ((1.48, .96, .480), (.28, .49, .31), (.10, -.06, -.13)),
        ((2.57, -.61, -.033), (.55, .38, .36), (.12, -.15, .64)),
        ((2.43, -1.84, -.041), (.39, .57, .25), (-.11, .13, -.37)),
        ((1.53, 2.48, -.030), (.54, .47, .32), (.12, .089, .92)),
        ((.16, 2.45, -.027), (.57, .37, .23), (.10, -.13, -.24)),
        ((-2.55, .94, -.034), (.43, .52, .34), (-.17, .11, -.66)),
    ):
        rock(fragments, center, dimensions, rotation, sides=7)

    for x, y, z, rx, ry, largest, count in (
        (-1.54, -2.48, -.027, .94, .21, .24, 33),
        (-2.48, -.96, -.027, .22, .85, .22, 19),
        (2.46, -1.10, -.030, .19, .90, .23, 26),
        (2.52, 1.66, -.031, .17, .56, .20, 20),
        (.58, 2.53, -.031, .91, .19, .20, 18),
        (-.54, -1.93, .286, .86, .070, .14, 24),
        (1.93, -.50, .283, .067, .78, .15, 17),
        (.53, -1.50, .485, .63, .082, .14, 15),
        (-1.49, .48, .485, .065, .48, .12, 13),
        (1.49, .55, .485, .065, .47, .13, 14),
        (1.06, -.48, .685, .075, .38, .12, 12),
        (-1.04, .12, .685, .064, .41, .11, 11),
        (-.33, 1.49, .485, .44, .065, .13, 12),
        (.52, .61, .89, .11, .080, .075, 7),
        (-1.28, -1.91, .286, .27, .060, .105, 20),
        (.61, -1.93, .286, .42, .063, .112, 24),
        (1.67, -1.92, .286, .18, .057, .110, 17),
        (1.93, 1.09, .283, .063, .27, .112, 16),
        (-.69, -1.51, .485, .37, .078, .104, 20),
        (1.49, -.96, .485, .063, .35, .105, 17),
        (.70, 1.50, .485, .36, .073, .112, 18),
        (1.08, -.46, .685, .069, .37, .104, 19),
        (-1.07, .30, .685, .064, .33, .100, 17),
        (.64, -.61, .89, .074, .10, .069, 13),
        (-.64, .30, .89, .068, .22, .070, 15),
    ):
        for _ in range(count):
            angle = RNG.uniform(0, tau)
            radius = RNG.random() ** .63
            center = (x + cos(angle) * radius * rx, y + sin(angle) * radius * ry, z)
            size = RNG.uniform(.037, largest) * (1 - radius * .32)
            dimensions = (size * RNG.uniform(.72, 1.25), size, size * RNG.uniform(.37, .77))
            rotation = (RNG.uniform(-.24, .24), RNG.uniform(-.24, .24), RNG.uniform(0, tau))
            rock(fragments, center, dimensions, rotation, sides=6)


def generate():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    scene = bpy.context.scene
    scene.name = 'Vertical-shaft sanctuary'
    scene.unit_settings.system = 'METRIC'
    collection = bpy.data.collections.new('Sanctuary')
    scene.collection.children.link(collection)
    settings = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    settings.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    dressed = material('Dressed charcoal stone', 'dark_rock_02', settings,
                       normal_strength=.52, brightness=.88)
    dark = material('Fractured charcoal rock', 'dark_rock', settings,
                    normal_strength=.82)
    dust = material('Gray stone dust', 'rock_01', settings,
                    normal_strength=.30, brightness=.68)
    z = 0
    for level, (width, height) in enumerate(TIERS, start=1):
        tier = Mesh()
        slab(tier, (0, 0, z), (width, width, height), .071, leveled=True)
        tier.object(f'Sanctuary_Tier_{level:02d}', collection, dressed, 1.58)
        z += height

    boundary = [(-8.1, CHAMBER_FRONT_Y), (8.1, CHAMBER_FRONT_Y), (8.1, 10.4), (-8.1, 10.4)]
    bed = Mesh()
    bed.append([(-8.85, ENTRANCE_Y, -.105), (8.85, ENTRANCE_Y, -.105),
                (8.85, 10.4, -.105), (-8.85, 10.4, -.105)], [(0, 1, 2, 3)])
    bed.object('Sanctuary_Foundation', collection, dark, 1.25)
    floor = Mesh()
    for fragment in fractures(boundary):
        floor_fragment(floor, fragment)
    ceiling = Mesh()
    roof(ceiling)
    ceiling.object('Sanctuary_Ceiling', collection, dressed, 1.55, fracture=dark)
    wall = Mesh()
    walls(wall)
    wall.object('Sanctuary_Walls', collection, dark, 1.82, smooth=True)
    piers = Mesh()
    for x, y, height, width, yaw in (
        (-4.93, -2.15, 5.14, .92, .08), (4.17, .50, 5.14, .87, -.14),
        (-6.82, 2.55, 5.14, .84, .07), (6.67, 4.45, 5.14, .92, .13),
        (-2.62, 7.54, 2.94, .73, -.15), (2.67, 7.70, 5.14, .71, .035),
    ):
        column(piers, x, y, height, width, yaw)
    piers.object('Sanctuary_Piers', collection, dressed, 1.42)
    fallen, fragments, sand = Mesh(), Mesh(), Mesh()
    rubble(fallen, fragments, sand)
    fallen.object('Sanctuary_Fallen', collection, dark, 1.55)
    fragments.object('Sanctuary_Rubble', collection, dark, 1.23)
    sand.object('Sanctuary_Sand', collection, dust, .79, smooth=True)
    entrance = [(-8.1, ENTRANCE_Y), (8.1, ENTRANCE_Y), (8.1, CHAMBER_FRONT_Y), (-8.1, CHAMBER_FRONT_Y)]
    for fragment in fractures(entrance):
        floor_fragment(floor, fragment)
    floor.object('Sanctuary_Floor', collection, dressed, 1.46)
    daylight = bpy.data.objects.new('Sanctuary_Daylight', None)
    daylight.location = OPENING
    daylight.empty_display_size = .25
    collection.objects.link(daylight)

    source = bpy.data.texts.load(str(HERE / 'generate.py'))
    source.name = 'generate.py'
    source.filepath = '//generate.py'
    source.use_fake_user = True
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE / 'sanctuary.blend'), relative_remap=False)
    bpy.ops.export_scene.gltf(filepath=str(ROOT / 'public/models/environment/sanctuary.glb'),
                              export_format='GLB', export_image_format='AUTO',
                              export_yup=True, export_tangents=True,
                              export_meshopt_compression_enable=True,
                              export_meshopt_extension='EXT_meshopt_compression')


if __name__ == '__main__':
    generate()
