"""Export the active studio's ASSET_ collections, excluding preview helpers."""

from pathlib import Path

import bpy


def export_blockout():
    scene = bpy.context.scene
    if scene.name != "Shogi_Asset_Studio" or not bpy.data.filepath:
        raise RuntimeError("Open the saved Shogi_Asset_Studio scene first.")
    if bpy.context.mode != "OBJECT":
        raise RuntimeError("Switch to Object Mode before exporting.")
    target = Path(bpy.data.filepath).parent.parent.parent / "public" / "models" / "blockout" / "shogi-blockout.glb"
    target.parent.mkdir(parents=True, exist_ok=True)
    selected = list(bpy.context.selected_objects)
    active = bpy.context.view_layer.objects.active
    try:
        bpy.ops.object.select_all(action="DESELECT")
        for coll in scene.collection.children:
            if coll.name.startswith("ASSET_"):
                for obj in coll.all_objects:
                    if obj.type == "MESH" and obj.visible_get():
                        obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=str(target), export_format="GLB", use_selection=True,
            use_active_scene=True, export_yup=True, export_apply=True,
            export_cameras=False, export_lights=False, export_animations=False,
            export_extras=True,
        )
    finally:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in selected:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = active
    return str(target)


if __name__ == "__main__":
    print(export_blockout())
