import hashlib
import json
import runpy
from pathlib import Path

import bpy

root = Path(bpy.data.filepath).parent
assert hashlib.sha256((root / "glyph-atlas.png").read_bytes()).hexdigest() == "4bc41f5e7c4fe12db8e72e04ef7abc6a67436ebe407ef95515ded797e2dc1cc9", "Authored Seifu atlas changed"
pieces = json.loads((root / "pieces.json").read_text(encoding="utf-8"))
profiles = json.loads((root / "shape-profiles.json").read_text(encoding="utf-8"))
expected_ids = {piece["id"] for piece in pieces}
assert len(pieces) == len(expected_ids) == 15
by_id = {piece["id"]: piece for piece in pieces}
assert by_id["King"]["shapeProfile"] == by_id["Jewel"]["shapeProfile"]
for piece in pieces:
    if piece["promotion"]:
        assert piece["shapeProfile"] == by_id[piece["promotion"]]["shapeProfile"], piece["id"]
atlas = bpy.data.images.get("Ichiji_Glyph_Atlas")
assert atlas is not None, "Missing authored glyph atlas"
unexpected_images = [image.name for image in bpy.data.images
                     if image != atlas and image.source != "VIEWER"]
assert not unexpected_images, "Forbidden source image datablocks: " + repr(unexpected_images)
assert atlas.source == "FILE" and atlas.packed_file, "Authored atlas must be a packed FILE image"
assert atlas.filepath.replace("\\", "/") == "//glyph-atlas.png", atlas.filepath
assert [image.name for image in bpy.data.images if image.packed_file] == [atlas.name]
assert not [material.name for material in bpy.data.materials if material.name.startswith("Bake_")]
for material in bpy.data.materials:
    if material.use_nodes:
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE":
                assert node.image == atlas, "Unexpected image node in " + material.name
for filename in ("generate.py", "lettering.py", "pieces.json", "shape-profiles.json", "ink-palette.json", "README.md"):
    text = bpy.data.texts[filename]
    assert text.filepath == "//" + filename
    assert text.as_string() == (root / filename).read_text(encoding="utf-8"), filename
expected_scenes = ["Ichiji_Closeup", "Ichiji_Export", "Ichiji_Game_Preview"]
generated_scenes = sorted(scene.name for scene in bpy.data.scenes if scene.name.startswith("Ichiji_"))
assert generated_scenes == expected_scenes, generated_scenes
scene = bpy.data.scenes["Ichiji_Export"]
assert {obj.name for obj in scene.objects if obj.parent is None} == expected_ids
assert len(scene.objects) == 45
fit_lettering = runpy.run_path(str(root / "lettering.py"))["fit_lettering"]
alpha = list(atlas.pixels)[3::4]
manifest = json.loads((root.parents[3] / "public/models/pieces/ichiji/manifest.json").read_text(encoding="utf8"))
palette = json.loads((root / "ink-palette.json").read_text(encoding="utf-8"))
promoted_ids = {p["promotion"] for p in pieces if p["promotion"]}
assert promoted_ids == {"Dragon", "Horse", "PromotedSilver", "PromotedKnight", "PromotedLance", "Tokin"}
assert manifest["inkPalette"] == palette
srgb = [int(palette["promoted"]["srgbHex"][i:i+2], 16) / 255 for i in (1, 3, 5)]
shu_linear = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in srgb]
ink_colors = []
geometry = []
profile_meshes = {}
for piece in pieces:
    obj = scene.objects[piece["id"]]
    assert obj.type == "EMPTY" and obj["piece_id"] == piece["id"] and obj["glyph"] == piece["glyph"]
    assert tuple(obj.location) == (0, 0, 0)
    assert tuple(obj.scale) == (1, 1, 1)
    assert tuple(obj.rotation_euler) == (0, 0, 0)
    assert {child.name for child in obj.children} == {piece["id"] + "_Wood", piece["id"] + "_Ink"}
    assert all(child.type == "MESH" for child in obj.children)
    profile = profiles[piece["shapeProfile"]]
    wood = next(child for child in obj.children if child.name.endswith("_Wood"))
    ink = next(child for child in obj.children if child.name.endswith("_Ink"))
    assert all(tuple(child.location) == (0, 0, 0) and tuple(child.scale) == (1, 1, 1)
               and tuple(child.rotation_euler) == (0, 0, 0) for child in obj.children)
    material = ink.data.materials[0]
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    color = shader.inputs["Base Color"]
    alpha_input = shader.inputs["Alpha"]
    assert alpha_input.is_linked and alpha_input.links[0].from_socket.name == "Alpha"
    assert alpha_input.links[0].from_node.image == atlas
    role = "promoted" if piece["id"] in promoted_ids else "normal"
    assert manifest["inkRoles"][piece["id"]] == role
    if role == "promoted":
        assert not color.is_linked
        assert all(abs(a-b) < 1e-6 for a,b in zip(color.default_value[:3], shu_linear))
    else:
        assert color.is_linked and color.links[0].from_socket.name == "Color"
        assert color.links[0].from_node.image == atlas
    ink_colors.append({"id": piece["id"], "role": role, "linearColor": list(color.default_value[:3]) if role == "promoted" else None, "atlasAlpha": True})
    vertices = [tuple(vertex.co) for vertex in wood.data.vertices]
    minimum = [min(v[axis] for v in vertices) for axis in range(3)]
    maximum = [max(v[axis] for v in vertices) for axis in range(3)]
    dimensions = [maximum[axis] - minimum[axis] for axis in range(3)]
    assert abs(minimum[2]) < 1e-6, (piece["id"], minimum)
    assert abs(minimum[0] + maximum[0]) < 1e-6
    for actual, expected in zip(dimensions, (profile["width"], profile["length"], profile["baseThickness"])):
        assert abs(actual - expected) < .012, (piece["id"], dimensions, profile)
    assert dimensions[0] < 1 and dimensions[1] < 1.09697
    half_width, half_length = profile["width"] / 2, profile["length"] / 2
    shoulder_x = half_width * profile["shoulderWidthRatio"]
    shoulder_y = profile["length"] * (profile["shoulderPosition"] - .5)
    for x, y in [(-half_width, -half_length), (half_width, -half_length),
                 (-shoulder_x, shoulder_y), (shoulder_x, shoulder_y), (0, half_length)]:
        assert min(((v[0] - x) ** 2 + (v[1] - y) ** 2) ** .5 for v in vertices) < profile["bevel"] * 2
    for face in wood.data.polygons:
        if face.normal.z > .99:
            for index in face.vertices:
                x, y, z = vertices[index]
                top = profile["baseThickness"] + (y / profile["length"] + .5) * (profile["tipThickness"] - profile["baseThickness"])
                assert abs(z - top) < profile["bevel"] * 2
    bottom_faces = [face for face in wood.data.polygons if all(abs(wood.data.vertices[i].co.z) < 1e-6 for i in face.vertices)]
    assert bottom_faces, piece["id"] + " has no flat bottom face"
    rear = max(v[2] for v in vertices if v[1] < -profile["length"] * .4)
    tip = max(v[2] for v in vertices if v[1] > profile["length"] * .4)
    assert abs(rear - profile["baseThickness"]) < .002 and abs(tip - profile["tipThickness"]) < .002
    assert rear - tip > .025, (piece["id"], rear, tip)
    for vertex in ink.data.vertices:
        x, y, z = vertex.co
        top = profile["baseThickness"] + (y / profile["length"] + .5) * (profile["tipThickness"] - profile["baseThickness"])
        assert abs(z - top - .001) < 1e-6, (piece["id"], tuple(vertex.co), top)
    fit = fit_lettering(piece, profile, tuple(atlas.size), alpha)
    ink_vertices = [tuple(v.co) for v in ink.data.vertices]
    actual = [min(v[0] for v in ink_vertices), min(v[1] for v in ink_vertices),
              max(v[0] for v in ink_vertices), max(v[1] for v in ink_vertices)]
    assert all(abs(a-b) < 1e-6 for a,b in zip(actual, fit["planeBounds"])), (piece["id"], actual, fit)
    assert max(fit["inkWidth"], fit["inkHeight"]) > .48, piece["id"] + " restored small universal fit"
    assert fit == manifest["letteringFits"][piece["id"]]
    uv = ink.data.uv_layers.active.data
    expected_uv = piece["atlasUVBounds"]
    assert [min(p.uv.x for p in uv),min(p.uv.y for p in uv),max(p.uv.x for p in uv),max(p.uv.y for p in uv)] == expected_uv
    signature = sorted(tuple(round(value, 6) for value in v) for v in vertices)
    prior = profile_meshes.setdefault(piece["shapeProfile"], signature)
    assert signature == prior, piece["id"] + " differs from physical profile"
    geometry.append({"id": piece["id"], "profile": piece["shapeProfile"], "dimensions": dimensions,
                     "baseHeight": rear, "tipHeight": tip, "flatBottom": True, "inkOffset": .001, "lettering": fit})
result = {"ok": True, "inkPalette": palette, "inkColors": ink_colors, "pieces": len(pieces), "sourcePhotoImages": [],
          "packedImages": [{"name": atlas.name, "path": atlas.filepath, "packed": True}],
          "generatedScenes": generated_scenes,
          "portableTexts": ["generate.py", "lettering.py", "pieces.json", "shape-profiles.json", "ink-palette.json", "README.md"], "geometry": geometry}
(root / "blender-verification.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
print(result)
