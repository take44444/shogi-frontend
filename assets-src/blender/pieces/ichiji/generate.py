from collections import Counter
import importlib.util
import json
import math
from pathlib import Path
import runpy

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(bpy.path.abspath(__file__)).resolve().parent
EXPORT = ROOT.parents[3] / "public/models/pieces/ichiji"
OUTPUT = ROOT.parents[3] / "test-results/piece-generation"
OUTPUT.mkdir(parents=True, exist_ok=True)
apply_preview_lighting = runpy.run_path(str(ROOT.parents[1] / "preview_lighting.py"))["apply_preview_lighting"]

spec = importlib.util.spec_from_file_location("ichiji_lettering", ROOT / "lettering.py")
lettering = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lettering)
surface_spec = importlib.util.spec_from_file_location("ichiji_surface", ROOT / "surface.py")
surface = importlib.util.module_from_spec(surface_spec)
surface_spec.loader.exec_module(surface)
wood_chroma = runpy.run_path(str(ROOT.parents[1] / "wood_chroma.py"))


def mesh_object(scene, name, vertices, uv=None, material=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], [(0, 1, 2, 3)])
    mesh.update()
    if uv:
        layer = mesh.uv_layers.new(name="UVMap")
        for loop, point in zip(layer.data, uv):
            loop.uv = point
    if material:
        mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


def material_nodes(name, shader_type):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    shader = nodes.new(shader_type)
    material.node_tree.links.new(shader.outputs[0], output.inputs["Surface"])
    return material, shader


def render_settings(scene, width, height, path, rig_scale=1.0, transparent=False):
    apply_preview_lighting(scene, rig_scale)
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.film_transparent = transparent
    scene.render.filepath = str(path)


def camera_at(scene, name, target, distance, elevation, scale):
    camera = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    scene.collection.objects.link(camera)
    camera.location = Vector(target) + Vector((0, -distance * math.cos(elevation), distance * math.sin(elevation)))
    camera.rotation_euler = (Vector(target) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.type, camera.data.ortho_scale = "ORTHO", scale
    scene.camera = camera
    return camera


def top_z(profile, y):
    station = (y + profile["length"] / 2) / profile["length"]
    return profile["baseThickness"] + station * (profile["tipThickness"] - profile["baseThickness"])


def piece_pair(scene, piece, profile, wood_material):
    width, length = profile["width"], profile["length"]
    shoulder_x = width * profile["shoulderWidthRatio"] / 2
    shoulder_y = length * (profile["shoulderPosition"] - .5)
    outline = [(-width / 2, -length / 2), (width / 2, -length / 2),
               (shoulder_x, shoulder_y), (0, length / 2), (-shoulder_x, shoulder_y)]
    vertices = [(x, y, 0) for x, y in outline] + [(x, y, top_z(profile, y)) for x, y in outline]
    faces = [tuple(reversed(range(5))), tuple(range(5, 10))]
    faces += [(i, (i + 1) % 5, (i + 1) % 5 + 5, i + 5) for i in range(5)]
    mesh = bpy.data.meshes.new(piece["id"] + "_Surface")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    body = bpy.data.objects.new(mesh.name, mesh)
    scene.collection.objects.link(body)
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    bevel = body.modifiers.new("Rounded exterior edges", "BEVEL")
    bevel.width, bevel.segments = profile["bevel"], 5
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    body.select_set(False)
    body["shape_profile"] = piece["shapeProfile"]
    mesh = body.data
    top = max((face for face in mesh.polygons if face.normal.z > .99), key=lambda face: face.area)
    for _ in range(3):
        mesh.materials.append(wood_material)
    uv = mesh.uv_layers.new(name="UVMap")
    for face in mesh.polygons:
        if face.index == top.index:
            face.material_index = 1
        elif abs(face.normal.y) > .7:
            face.material_index = 2
        for index in face.loop_indices:
            x, y, z = mesh.vertices[mesh.loops[index].vertex_index].co
            if face.material_index == 2:
                uv.data[index].uv = (x / width + .5, z / profile["baseThickness"])
            elif face.material_index == 0 and abs(face.normal.x) > .4:
                uv.data[index].uv = (z / profile["baseThickness"], y / length + .5)
            else:
                uv.data[index].uv = (x / width + .5, y / length + .5)

    root = bpy.data.objects.new(piece["id"], None)
    scene.collection.objects.link(root)
    root["piece_id"], root["glyph"] = piece["id"], piece["glyph"]
    root["placement"] = "Bottom origin; Blender tip +Y; glTF tip -Z; board placement height .025"
    body.parent = root
    return root, body


def generated_image(name, data, color_space):
    height, width = data.shape[:2]
    rgba = np.ones((height, width, 4), dtype=np.float32)
    rgba[..., :3] = data[..., None] if data.ndim == 2 else data
    existing = bpy.data.images.get(name)
    if existing:
        bpy.data.images.remove(existing, do_unlink=True)
    image = bpy.data.images.new(name, width=width, height=height, alpha=False)
    image.colorspace_settings.name = color_space
    image.pixels.foreach_set(rgba.reshape(-1))
    image.filepath_raw = str(OUTPUT / (name + ".png"))
    image.file_format = "PNG"
    image.save()
    image.pack()
    image.filepath_raw = "//" + name + ".png"
    return image


def surface_material(name, color, normal, roughness=None):
    existing = bpy.data.materials.get(name)
    if existing:
        bpy.data.materials.remove(existing, do_unlink=True)
    material, shader = material_nodes(name, "ShaderNodeBsdfPrincipled")
    shader.inputs["Metallic"].default_value = 0
    shader.inputs["Roughness"].default_value = surface.SPEC["woodRoughness"]
    shader.inputs["Specular IOR Level"].default_value = .075
    nodes, links = material.node_tree.nodes, material.node_tree.links
    for image, socket in ((color, "Base Color"), (roughness, "Roughness")):
        if image:
            node = nodes.new("ShaderNodeTexImage")
            node.image = image
            links.new(node.outputs["Color"], shader.inputs[socket])
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = normal
    normal_map = nodes.new("ShaderNodeNormalMap")
    links.new(texture.outputs["Color"], normal_map.inputs["Color"])
    links.new(normal_map.outputs["Normal"], shader.inputs["Normal"])
    return material


def tint_wood(color, material):
    pixels = np.floor(np.asarray(color, dtype=np.float32) * 255 + .5).astype(np.uint8)
    return wood_chroma["transform_rgb8"](pixels, material) / 255


def preflight(pairs, profiles, pieces):
    for piece in pieces:
        piece_id = piece["id"]
        mesh = pairs[piece_id][1].data
        profile = profiles[piece["shapeProfile"]]
        edges, directed = Counter(), Counter()
        for face in mesh.polygons:
            assert face.area > 1e-14, (piece_id, "degenerate face", face.index)
            vertices = list(face.vertices)
            for a, b in zip(vertices, vertices[1:] + vertices[:1]):
                edges[tuple(sorted((a, b)))] += 1
                directed[a, b] += 1
        assert all(count == 2 for count in edges.values()), (piece_id, "edge incidence")
        assert all(directed[b, a] == count for (a, b), count in directed.items()), (piece_id, "winding")
        assert len(mesh.vertices) - len(edges) + len(mesh.polygons) == 2, (piece_id, "Euler characteristic")

        top, = [face for face in mesh.polygons if face.material_index == 1]
        for index in top.vertices:
            point = mesh.vertices[index].co
            assert abs(point.z - top_z(profile, point.y)) < 1e-6, (piece_id, "top plane", tuple(point))


def bake_materials(pieces, pairs, profiles, fits, atlas, promoted_ids, srgb):
    wood, wood_normal = surface.wood_maps(profiles[pieces[0]["shapeProfile"]])
    wood_roughness = np.full(wood.shape[:2], surface.SPEC["woodRoughness"])
    wood_material = surface_material(
        "Honey_Wood",
        generated_image("Surface_Wood_Color", tint_wood(wood, "Honey_Wood"), "sRGB"),
        generated_image("Surface_Wood_Normal", wood_normal, "Non-Color"),
        generated_image("Surface_Wood_Roughness", wood_roughness, "Non-Color"),
    )

    uv = surface.pixel_centers()
    ex, ez = np.meshgrid(uv - .5, uv * .23)
    rings = np.sin(np.sqrt((ex + .7) ** 2 + (ez + .35) ** 2) * 900) * .012
    end_color = np.asarray([.855, .719, .468]) + rings[..., None] * np.asarray([1, .8, .6])
    end_normal = np.dstack([np.full_like(ex, .5), np.full_like(ex, .5), np.ones_like(ex)])
    end_material = surface_material(
        "Honey_Endgrain",
        generated_image("Surface_Endgrain_Color", tint_wood(end_color, "Honey_Endgrain"), "sRGB"),
        generated_image("Surface_Endgrain_Normal", end_normal, "Non-Color"),
        generated_image("Surface_Endgrain_Roughness", wood_roughness, "Non-Color"),
    )

    width, height = atlas.size
    atlas_rgba = np.empty(width * height * 4, dtype=np.float32)
    atlas.pixels.foreach_get(atlas_rgba)
    atlas_alpha = atlas_rgba.reshape(height, width, 4)[..., 3]
    for piece in pieces:
        piece_id = piece["id"]
        profile = profiles[piece["shapeProfile"]]
        u0, v0, u1, v1 = piece["atlasUVBounds"]
        alpha = atlas_alpha[round(v0 * height):round(v1 * height), round(u0 * width):round(u1 * width)]
        pigment = srgb if piece_id in promoted_ids else (0, 0, 0)
        wood, normal = surface.wood_maps(profile)
        color = surface.paint_glyph(tint_wood(wood, "Honey_Wood"), profile, fits[piece_id], alpha, pigment)
        painted = surface_material(
            "Painted_" + piece_id,
            generated_image("Surface_" + piece_id + "_Color", color, "sRGB"),
            generated_image("Surface_" + piece_id + "_Normal", normal, "Non-Color"),
        )
        materials = pairs[piece_id][1].data.materials
        materials[0], materials[1], materials[2] = wood_material, painted, end_material


def setup_macro_preview(pairs):
    macro=bpy.data.scenes.new("Ichiji_Macro")
    clone_pair(macro,pairs["Bishop"],"Macro_Bishop",(-.49,0,0))
    clone_pair(macro,pairs["Horse"],"Macro_Horse",(.49,0,0))
    camera_at(macro,"Macro_Camera",(0,0,.12),5,math.radians(38),1.95)
    render_settings(macro,1600,1100,OUTPUT / "painted-macro.png", rig_scale=.32)


def clone_pair(scene, pair, name, location, rotation=0):
    root = pair[0].copy()
    root.name = name
    root.location, root.rotation_euler = location, (0, 0, rotation)
    scene.collection.objects.link(root)
    for original in pair[1:]:
        obj = original.copy()
        obj.parent = root
        scene.collection.objects.link(obj)


def generate(geometry_only=False):
    source = bpy.data.scenes.get("Shogi_Asset_Studio")
    if not source:
        raise RuntimeError("The saved Shogi_Asset_Studio scene is required")
    bpy.context.window.scene = source
    generated_objects = set()
    for old_scene in list(bpy.data.scenes):
        if old_scene.name.startswith("Ichiji_"):
            generated_objects.update(old_scene.objects)
            bpy.data.scenes.remove(old_scene)
    generated_meshes = set()
    generated_materials = set()
    for obj in generated_objects:
        if not obj.users_scene:
            if obj.type == "MESH":
                generated_meshes.add(obj.data)
                generated_materials.update(obj.data.materials)
            bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in generated_meshes:
        if not mesh.users:
            bpy.data.meshes.remove(mesh)
    for material in generated_materials:
        if not material.users:
            bpy.data.materials.remove(material)
    for image in list(bpy.data.images):
        if image.name == "Ichiji_Glyph_Atlas" or image.name.startswith("Surface_"):
            bpy.data.images.remove(image, do_unlink=True)
    pieces = json.loads((ROOT / "pieces.json").read_text(encoding="utf-8"))
    if len(pieces) != 15 or len({p["id"] for p in pieces}) != 15:
        raise RuntimeError("The registry must contain 15 unique pieces")
    palette = json.loads((ROOT / "ink-palette.json").read_text(encoding="utf-8"))
    promoted_ids = {p["promotion"] for p in pieces if p["promotion"]}
    srgb = [int(palette["promoted"]["srgbHex"][i:i+2], 16) / 255 for i in (1, 3, 5)]

    profiles = json.loads((ROOT / "shape-profiles.json").read_text(encoding="utf-8"))
    license_notice = (ROOT / "LICENSE.txt").read_text(encoding="utf-8").strip()
    atlas = bpy.data.images.load(str(ROOT / "glyph-atlas.png"), check_existing=False)
    atlas.name = "Ichiji_Glyph_Atlas"
    atlas.alpha_mode = "STRAIGHT"
    atlas.pack()
    atlas.use_fake_user = True
    alpha = list(atlas.pixels)[3::4]
    fits = {p["id"]: lettering.fit_lettering(p, profiles[p["shapeProfile"]], tuple(atlas.size), alpha) for p in pieces}
    scene = bpy.data.scenes.new("Ichiji_Export")
    bpy.context.window.scene = scene
    sample = source.objects["Piece_Blockout_Black_00"]
    pairs = {p["id"]: piece_pair(scene, p, profiles[p["shapeProfile"]], sample.data.materials[0])
             for p in pieces}
    preflight(pairs,profiles,pieces)
    if geometry_only:
        return {"ok": True, "phase": "geometry preflight"}
    bake_materials(pieces,pairs,profiles,fits,atlas,promoted_ids,srgb)
    EXPORT.mkdir(parents=True, exist_ok=True)
    for piece in pieces:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in pairs[piece["id"]]:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = pairs[piece["id"]][0]
        bpy.ops.export_scene.gltf(filepath=str(EXPORT / piece["exportFile"]), export_format="GLB",
                                  use_selection=True, use_active_scene=True, export_yup=True,
                                  export_apply=True, export_extras=True, export_cameras=False,
                                  export_lights=False, export_animations=False, export_image_format="AUTO")
    closeup = bpy.data.scenes.new("Ichiji_Closeup")
    for i, piece in enumerate(pieces):
        clone_pair(closeup, pairs[piece["id"]], "Closeup_" + piece["id"], ((i % 5 - 2) * 1.02, (1 - i // 5) * 1.25, .025))
    mat, shader = material_nodes("Ichiji_Background", "ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value = (.33, .25, .17, 1)
    mesh_object(closeup, "Closeup_Background", [(-8, -8, -.01), (8, -8, -.01), (8, 8, -.01), (-8, 8, -.01)], material=mat)
    camera_at(closeup, "Closeup_Camera", (0, 0, 0), 12, math.radians(65), 5.6)
    render_settings(closeup, 1800, 1350, OUTPUT / "all-pieces.png", rig_scale=1.25)
    game = bpy.data.scenes.new("Ichiji_Game_Preview")
    for obj in source.objects:
        if not obj.name.startswith("Piece_") and obj.type != "LIGHT":
            game.collection.objects.link(obj)
    game.camera = source.objects["Camera_Game_Preview"]
    order = ["Lance", "Knight", "Silver", "Gold", "King", "Gold", "Silver", "Knight", "Lance", "Bishop", "Rook"] + ["Pawn"] * 9
    for original in (o for o in source.objects if o.name.startswith("Piece_Blockout_")):
        id = order[int(original.name.rsplit("_", 1)[1])]
        if id == "King" and "White" in original.name:
            id = "Jewel"
        clone_pair(game, pairs[id], "Game_" + original.name, original.location.copy(), original.rotation_euler.z)
    for i, piece in enumerate(pieces[9:]):
        clone_pair(game, pairs[piece["id"]], "Game_" + piece["id"], (i - 2.5, 0, .025))
    render_settings(game, 1600, 900, OUTPUT / "game-camera.png")
    setup_macro_preview(pairs)
    apply_preview_lighting(source)
    manifest = {
        "set": "ichiji",
        "license": license_notice,
        "coordinates": {"cellWidth": 1, "up": "+Y", "tip": "-Z", "origin": "bottom", "placementHeight": .025},
        "atlas": {"embeddedInGlb": False, "sourceFile": "assets-src/blender/pieces/ichiji/glyph-atlas.png"},
        "shapeProfiles": profiles,
        "surfaceSpec": surface.SPEC,
        "inkPalette": palette,
        "inkRoles": {p["id"]: "promoted" if p["id"] in promoted_ids else "normal" for p in pieces},
        "letteringFits": fits,
        "pieces": pieces,
    }
    (EXPORT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    for filename in ("generate.py", "surface.py", "lettering.py", "pieces.json", "shape-profiles.json", "ink-palette.json", "verify_blender.py"):
        existing = bpy.data.texts.get(filename)
        if existing:
            bpy.data.texts.remove(existing)
        text = bpy.data.texts.load(str(ROOT / filename))
        text.filepath = "//" + filename
        text.use_fake_user = True
    existing = bpy.data.texts.get("preview_lighting.py")
    if existing:
        bpy.data.texts.remove(existing)
    lighting_text = bpy.data.texts.load(str(ROOT.parents[1] / "preview_lighting.py"))
    lighting_text.filepath = "//../../preview_lighting.py"
    lighting_text.use_fake_user = True
    for filename in ("wood_chroma.py", "environment_materials.py"):
        existing = bpy.data.texts.get(filename)
        if existing:
            bpy.data.texts.remove(existing)
        text = bpy.data.texts.load(str(ROOT.parents[1] / filename))
        text.filepath = "//../../" + filename
        text.use_fake_user = True
    atlas.filepath_raw = "//glyph-atlas.png"
    bpy.context.window.scene = closeup
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.camera = closeup.camera
            area.spaces.active.region_3d.view_perspective = "CAMERA"
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "ichiji.blend"), relative_remap=False)
    return {"pieces": len(pieces), "export": str(EXPORT), "blend": str(ROOT / "ichiji.blend")}


if __name__ == "__main__":
    print(generate())
