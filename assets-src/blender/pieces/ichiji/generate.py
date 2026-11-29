import json
import math
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(bpy.path.abspath(__file__)).resolve().parent
EXPORT = ROOT.parents[3] / "public/models/pieces/ichiji"
import importlib.util

spec = importlib.util.spec_from_file_location("ichiji_lettering", ROOT / "lettering.py")
lettering = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lettering)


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


def render_settings(scene, width, height, path, transparent=False):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = not transparent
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


def piece_body(scene, piece, profile, material):
    width, length = profile["width"], profile["length"]
    shoulder_x = width * profile["shoulderWidthRatio"] / 2
    shoulder_y = length * (profile["shoulderPosition"] - .5)
    outline = [(-width / 2, -length / 2), (width / 2, -length / 2),
               (shoulder_x, shoulder_y), (0, length / 2), (-shoulder_x, shoulder_y)]
    vertices = [(x, y, 0) for x, y in outline] + [(x, y, top_z(profile, y)) for x, y in outline]
    faces = [tuple(reversed(range(5))), tuple(range(5, 10))]
    faces += [(i, (i + 1) % 5, (i + 1) % 5 + 5, i + 5) for i in range(5)]
    mesh = bpy.data.meshes.new(piece["id"] + "_Wood")
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(material)
    mesh.update()
    body = bpy.data.objects.new(piece["id"] + "_Wood", mesh)
    scene.collection.objects.link(body)
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    bevel = body.modifiers.new("Small edge bevel", "BEVEL")
    bevel.width, bevel.segments = profile["bevel"], 2
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    body.select_set(False)
    body["shape_profile"] = piece["shapeProfile"]
    return body


def piece_pair(scene, piece, profile, wood_material, atlas, fit, ink_color):
    body = piece_body(scene, piece, profile, wood_material)
    mat, shader = material_nodes("Ink_" + piece["id"], "ShaderNodeBsdfPrincipled")
    shader.inputs["Roughness"].default_value = 0.68
    texture = mat.node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = atlas
    texture.interpolation = "Linear"
    if ink_color is None:
        mat.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    else:
        shader.inputs["Base Color"].default_value = (*ink_color, 1)
    mat.node_tree.links.new(texture.outputs["Alpha"], shader.inputs["Alpha"])
    mat.surface_render_method = "DITHERED"
    u0, v0, u1, v1 = piece["atlasUVBounds"]
    x0, y0, x1, y1 = fit["planeBounds"]
    face = mesh_object(scene, piece["id"] + "_Ink",
                       [(x, y, top_z(profile, y) + .001)
                        for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))],
                       [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], mat)
    root = bpy.data.objects.new(piece["id"], None)
    scene.collection.objects.link(root)
    root["piece_id"], root["glyph"] = piece["id"], piece["glyph"]
    root["source_photo"], root["source_crop_pixels"] = piece["sourcePhoto"], piece["crop"]
    root["placement"] = "Bottom origin; Blender tip +Y; glTF tip -Z; board placement height .025"
    body.parent = face.parent = root
    return root, body, face


def clone_pair(scene, pair, name, location, rotation=0):
    root = pair[0].copy()
    root.name = name
    root.location, root.rotation_euler = location, (0, 0, rotation)
    scene.collection.objects.link(root)
    for original in pair[1:]:
        obj = original.copy()
        obj.parent = root
        scene.collection.objects.link(obj)


def generate():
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
        if image.source == "FILE":
            bpy.data.images.remove(image, do_unlink=True)
    pieces = json.loads((ROOT / "pieces.json").read_text(encoding="utf-8"))
    if len(pieces) != 15 or len({p["id"] for p in pieces}) != 15:
        raise RuntimeError("The registry must contain 15 unique pieces")
    palette = json.loads((ROOT / "ink-palette.json").read_text(encoding="utf-8"))
    promoted_ids = {p["promotion"] for p in pieces if p["promotion"]}
    srgb = [int(palette["promoted"]["srgbHex"][i:i+2], 16) / 255 for i in (1, 3, 5)]
    shu_linear = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in srgb]
    profiles = json.loads((ROOT / "shape-profiles.json").read_text(encoding="utf-8"))
    provenance = json.loads((ROOT / "references/manifest.json").read_text(encoding="utf-8"))
    atlas = bpy.data.images.load(str(ROOT / "glyph-atlas.png"), check_existing=False)
    atlas.name = "Ichiji_Glyph_Atlas"
    atlas.alpha_mode = "STRAIGHT"
    atlas.pack()
    alpha = list(atlas.pixels)[3::4]
    fits = {p["id"]: lettering.fit_lettering(p, profiles[p["shapeProfile"]], tuple(atlas.size), alpha) for p in pieces}
    (ROOT / "lettering-evidence.json").write_text(json.dumps(fits, indent=2) + "\n", encoding="utf-8", newline="\n")
    scene = bpy.data.scenes.new("Ichiji_Export")
    bpy.context.window.scene = scene
    sample = source.objects["Piece_Blockout_Black_00"]
    pairs = {p["id"]: piece_pair(scene, p, profiles[p["shapeProfile"]], sample.data.materials[0], atlas, fits[p["id"]], shu_linear if p["id"] in promoted_ids else None) for p in pieces}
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
    closeup.world = source.world
    for light in (o for o in source.objects if o.type == "LIGHT"):
        obj = light.copy()
        obj.data = light.data.copy()
        obj.location *= 1.25
        obj.data.energy *= 2
        closeup.collection.objects.link(obj)
    for i, piece in enumerate(pieces):
        clone_pair(closeup, pairs[piece["id"]], "Closeup_" + piece["id"], ((i % 5 - 2) * 1.02, (1 - i // 5) * 1.25, .025))
    mat, shader = material_nodes("Ichiji_Background", "ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value = (.33, .25, .17, 1)
    mesh_object(closeup, "Closeup_Background", [(-8, -8, -.01), (8, -8, -.01), (8, 8, -.01), (-8, 8, -.01)], material=mat)
    camera_at(closeup, "Closeup_Camera", (0, 0, 0), 12, math.radians(65), 5.6)
    render_settings(closeup, 1800, 1350, ROOT / "all-pieces.png")
    bpy.context.window.scene = closeup
    bpy.ops.render.render(write_still=True)
    game = bpy.data.scenes.new("Ichiji_Game_Preview")
    game.world = source.world
    for obj in source.objects:
        if not obj.name.startswith("Piece_"):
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
    render_settings(game, 1600, 900, ROOT / "game-camera.png")
    bpy.context.window.scene = game
    bpy.ops.render.render(write_still=True)
    manifest = {"set": "ichiji", "source": provenance["page"], "license": provenance["license"],
                "coordinates": {"cellWidth": 1, "up": "+Y", "tip": "-Z", "origin": "bottom", "placementHeight": .025},
                "atlas": {"embeddedInGlb": True, "sourceFile": "assets-src/blender/pieces/ichiji/glyph-atlas.png"}, "shapeProfiles": profiles, "inkOffset": .001, "inkPalette": palette, "inkRoles": {p["id"]: "promoted" if p["id"] in promoted_ids else "normal" for p in pieces}, "letteringFits": fits, "pieces": pieces}
    (EXPORT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    for filename in ("generate.py", "lettering.py", "pieces.json", "shape-profiles.json", "ink-palette.json", "README.md"):
        existing = bpy.data.texts.get(filename)
        if existing:
            bpy.data.texts.remove(existing)
        text = bpy.data.texts.load(str(ROOT / filename))
        text.filepath = "//" + filename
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
