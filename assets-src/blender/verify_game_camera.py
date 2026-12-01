import math

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


def verify_floor_coverage(scene):
    camera = scene.objects["Camera_Game_Preview"]
    assert camera.data.type == "ORTHO", "Floor coverage requires the orthographic game camera"
    with bpy.context.temp_override(scene=scene, view_layer=scene.view_layers[0]):
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        frame = camera.data.view_frame(scene=scene)
        left, right = min(point.x for point in frame), max(point.x for point in frame)
        bottom, top = min(point.y for point in frame), max(point.y for point in frame)
        direction = camera.matrix_world.to_quaternion() @ Vector((0, 0, -1))

        def origin(u, v):
            return camera.matrix_world @ Vector((left + (right - left) * u,
                                                 bottom + (top - bottom) * v, frame[0].z))

        def cast(u, v):
            hit, _, _, _, obj, _ = scene.ray_cast(depsgraph, origin(u, v), direction,
                                                 distance=camera.data.clip_end)
            return obj.name if hit else None

        corners = [cast(u, v) for u, v in ((0, 0), (1, 0), (0, 1), (1, 1))]
        grid = [cast(x / 4, y / 4) for x in range(5) for y in range(5)]
        planks = sorted((obj for obj in scene.objects
                         if obj.name.startswith("Floor_Plank_Blockout_")),
                        key=lambda obj: obj.location.x)
        seams = []
        for a, b in zip(planks, planks[1:]):
            x = (a.location.x + b.location.x) / 2
            for v in (0.01, 0.99):
                ray_origin = origin(0.5, v)
                floor_z = max((a.matrix_world @ Vector(corner)).z for corner in a.bound_box)
                point = ray_origin + direction * ((floor_z - ray_origin.z) / direction.z)
                point.x = x
                projected = world_to_camera_view(scene, camera, point)
                if 0 <= projected.x <= 1:
                    seams.append(cast(projected.x, v))
        result = {
            "corner_samples": len(corners),
            "corner_floor_hits": sum(name is not None and name.startswith("Floor_") for name in corners),
            "grid_samples": len(grid),
            "grid_geometry_hits": sum(name is not None for name in grid),
            "seam_samples": len(seams),
            "seam_floor_hits": sum(name is not None and name.startswith("Floor_") for name in seams),
            "underlay_hits": sum(name == "Floor_Underlay_Blockout" for name in seams),
        }
    assert result["corner_floor_hits"] == result["corner_samples"], f"Camera corners miss floor: {result}"
    assert result["grid_geometry_hits"] == result["grid_samples"], f"Camera frame reveals background: {result}"
    assert result["seam_samples"] > 0, "No visible plank joints sampled"
    assert result["seam_floor_hits"] == result["seam_samples"], f"Plank joints reveal background: {result}"
    assert result["underlay_hits"] > 0, f"Plank joints need continuous backing: {result}"
    return result


def verify_game_camera(scene):
    camera = scene.objects["Camera_Game_Preview"]
    assert scene.camera == camera, "The game camera must be active"
    bpy.context.view_layer.update()
    forward = camera.matrix_world.to_quaternion() @ Vector((0, 0, -1))
    elevation = math.degrees(math.asin(-forward.z))
    assert abs(elevation - 67) < 0.1, f"Expected 67 degree elevation, got {elevation}"
    assert abs(forward.x) < 1e-5, "Keep the camera facing from the player's side"
    assert camera.data.type == "ORTHO", "Keep the orthographic projection"
    game_pieces = {obj for obj in scene.objects if obj.type == "EMPTY" and obj.name.startswith("Game_")}
    targets = [obj for obj in scene.objects if obj.type == "MESH" and (
        obj.name.startswith(("Board_", "Stand_", "Piece_Blockout_")) or obj.parent in game_pieces
    )]
    assert len([obj for obj in targets if obj.name.startswith("Board_Grid_")]) == 20
    blockout_count = len([obj for obj in targets if obj.name.startswith("Piece_Blockout_")])
    assert (blockout_count, len(game_pieces)) in ((40, 0), (0, 46)), "Expected the studio or carved-piece preview layout"
    assert all(any(obj.parent == piece for obj in targets) for piece in game_pieces), "Every preview piece needs a mesh"
    assert len([obj for obj in targets if obj.name.startswith("Board_Foot_Blockout")]) == 4
    for side in ("Black", "White"):
        for member in ("Leg", "Apron", "Stretcher"):
            assert len([obj for obj in targets if obj.name.startswith(f"Stand_{side}_{member}_")]) == 4
    for obj in targets:
        points = ((vertex.co for vertex in obj.data.vertices)
                  if obj.name.startswith(("Board_", "Stand_"))
                  else (Vector(corner) for corner in obj.bound_box))
        for vertex in points:
            point = world_to_camera_view(scene, camera, obj.matrix_world @ vertex)
            assert 0 <= point.x <= 1 and 0 <= point.y <= 1 and point.z > 0, f"Clipped {obj.name}"
    board = scene.objects["Board_Blockout"]
    top = [board.matrix_world @ Vector(corner) for corner in board.bound_box
           if abs((board.matrix_world @ Vector(corner)).z) < 1e-4]
    projected = [world_to_camera_view(scene, camera, point) for point in top]
    area = ((max(point.x for point in projected) - min(point.x for point in projected))
            * (max(point.y for point in projected) - min(point.y for point in projected)))
    assert area > 0.2, "Board must occupy a useful part of the frame"
    return {"elevation_degrees": elevation, "board_frame_area": area,
            "visible_targets": len(targets), "all_cells_board_feet_and_stands_visible": True,
            "floor_coverage": verify_floor_coverage(scene)}


if __name__ == "__main__":
    print(verify_game_camera(bpy.data.scenes["Shogi_Asset_Studio"]))
