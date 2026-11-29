import json
from pathlib import Path

import bpy

root = Path(bpy.data.filepath).parent
pieces = json.loads((root / "pieces.json").read_text(encoding="utf-8"))
expected_ids = {piece["id"] for piece in pieces}
assert len(pieces) == len(expected_ids) == 15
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
for filename in ("generate.py", "pieces.json", "README.md"):
    text = bpy.data.texts[filename]
    assert text.filepath == "//" + filename
    assert text.as_string() == (root / filename).read_text(encoding="utf-8"), filename
expected_scenes = ["Ichiji_Closeup", "Ichiji_Export", "Ichiji_Game_Preview"]
generated_scenes = sorted(scene.name for scene in bpy.data.scenes if scene.name.startswith("Ichiji_"))
assert generated_scenes == expected_scenes, generated_scenes
scene = bpy.data.scenes["Ichiji_Export"]
assert {obj.name for obj in scene.objects if obj.parent is None} == expected_ids
assert len(scene.objects) == 45
for piece in pieces:
    obj = scene.objects[piece["id"]]
    assert obj.type == "EMPTY" and obj["piece_id"] == piece["id"] and obj["glyph"] == piece["glyph"]
    assert tuple(obj.location) == (0, 0, 0)
    assert tuple(obj.scale) == (1, 1, 1)
    assert tuple(obj.rotation_euler) == (0, 0, 0)
    assert {child.name for child in obj.children} == {piece["id"] + "_Wood", piece["id"] + "_Ink"}
    assert all(child.type == "MESH" for child in obj.children)
result = {"ok": True, "pieces": len(pieces), "sourcePhotoImages": [],
          "packedImages": [{"name": atlas.name, "path": atlas.filepath, "packed": True}],
          "generatedScenes": generated_scenes,
          "portableTexts": ["generate.py", "pieces.json", "README.md"]}
(root / "blender-verification.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
print(result)
