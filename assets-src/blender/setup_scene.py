import math
from pathlib import Path
import runpy

import bpy
from mathutils import Vector


SCENE_NAME = "Shogi_Asset_Studio"
BOARD_WIDTH = 9.6
BOARD_DEPTH = BOARD_WIDTH * 36 / 33
BOARD_MARGIN = 0.3
CELL_WIDTH = (BOARD_WIDTH - 2 * BOARD_MARGIN) / 9
CELL_DEPTH = (BOARD_DEPTH - 2 * BOARD_MARGIN) / 9
STAND_SIZE = BOARD_WIDTH * 12 / 33
STAND_TOP_Z = -BOARD_WIDTH * 1.5 / 33
STAND_THICKNESS = BOARD_WIDTH / 33
STAND_CENTER_X = BOARD_WIDTH / 2 + 0.35 + STAND_SIZE / 2
CM = BOARD_WIDTH / 33
BOARD_THICKNESS_CM = 15
FOOT_HEIGHT_CM = 10
BOARD_THICKNESS = BOARD_THICKNESS_CM * CM
FOOT_HEIGHT = FOOT_HEIGHT_CM * CM
FLOOR_TOP_Z = -(BOARD_THICKNESS + FOOT_HEIGHT)
STAND_LEG_TOP_Z = STAND_TOP_Z - STAND_THICKNESS
STAND_LEG_HEIGHT = STAND_LEG_TOP_Z - FLOOR_TOP_Z
FLOOR_THICKNESS = 0.16
FLOOR_PLANK_COUNT = 32
FLOOR_PLANK_PITCH = 0.8
FLOOR_PLANK_WIDTH = 0.78
FLOOR_PLANK_LENGTH = 22
FLOOR_UNDERLAY_THICKNESS = 0.08
FOOT_RADIUS = 5.4 * CM / 2
FOOT_PROFILE = (
    (0.00, 0.30), (0.03, 0.30), (0.12, 0.65), (0.28, 1.00),
    (0.40, 0.95), (0.46, 0.65), (0.50, 0.35), (0.55, 0.40),
    (0.62, 0.75), (0.76, 1.00), (0.92, 0.98), (1.00, 0.90),
)


def material(name, color, roughness=0.6, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if shader is None:
        shader = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        output = mat.node_tree.nodes.new("ShaderNodeOutputMaterial")
        mat.node_tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    return mat


def collection(scene, name):
    if scene.collection.children.get(name):
        return scene.collection.children[name]
    coll = bpy.data.collections.new(name)
    scene.collection.children.link(coll)
    return coll


def mesh_object(name, vertices, faces, coll, mat):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    coll.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def box_geometry(dimensions):
    x, y, z = (d / 2 for d in dimensions)
    vertices = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z),
                (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
    faces = [(3, 2, 1, 0), (0, 1, 5, 4), (1, 2, 6, 5),
             (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
    return vertices, faces


def foot_geometry():
    vertices = [
        (FOOT_RADIUS * radius * math.cos(i * math.tau / 8),
         FOOT_RADIUS * radius * math.sin(i * math.tau / 8),
         FOOT_HEIGHT * height)
        for height, radius in FOOT_PROFILE for i in range(8)
    ]
    faces = [tuple(reversed(range(8)))]
    for ring in range(len(FOOT_PROFILE) - 1):
        for i in range(8):
            a = ring * 8 + i
            b = ring * 8 + (i + 1) % 8
            faces.append((a, b, b + 8, a + 8))
    faces.append(tuple((len(FOOT_PROFILE) - 1) * 8 + i for i in range(8)))
    return vertices, faces


def box(name, location, dimensions, coll, mat, bevel=0.0):
    obj = mesh_object(name, *box_geometry(dimensions), coll, mat)
    obj.location = location
    if bevel:
        modifier = obj.modifiers.new("Edge_Softening", "BEVEL")
        modifier.width = bevel
        modifier.segments = 2
    return obj


def replace_geometry(obj, geometry, z):
    mesh = obj.data
    owners = bpy.data.user_map(subset={mesh}).get(mesh, set())
    if owners - {obj}:
        mesh = mesh.copy()
        obj.data = mesh
    mesh.clear_geometry()
    mesh.from_pydata(geometry[0], [], geometry[1])
    mesh.update()
    obj.scale = (1, 1, 1)
    obj.location.z = z


STAND_LEG_PROFILE = ((0, 1.4), (0.08, 1.35), (0.32, 0.9),
                     (0.55, 0.85), (0.85, 1.0), (1, 1.1))
STAND_APRON_PROFILE = ((-1, 1), (1, 1), (1, 0), (0.86, 0),
                       (0.72, 0.3), (0.58, 0.48), (0.43, 0.48),
                       (0.3, 0.7), (0.12, 0.75), (0, 0.65),
                       (-0.12, 0.75), (-0.3, 0.7), (-0.43, 0.48),
                       (-0.58, 0.48), (-0.72, 0.3), (-0.86, 0), (-1, 0))
STAND_STRETCHER_PROFILE = ((-1, 0), (-0.7, 0.04), (-0.35, 0.25), (0, 0.34),
                           (0.35, 0.25), (0.7, 0.04), (1, 0), (1, 0.85),
                           (0.7, 0.89), (0.35, 1.1), (0, 1.19),
                           (-0.35, 1.1), (-0.7, 0.89), (-1, 0.85))


def stand_leg_geometry():
    section = ((-0.7, -1), (0.7, -1), (1, -0.7), (1, 0.7),
               (0.7, 1), (-0.7, 1), (-1, 0.7), (-1, -0.7))
    vertices = [(x * width_cm * CM / 2, y * width_cm * CM / 2, height_fraction * STAND_LEG_HEIGHT)
                for height_fraction, width_cm in STAND_LEG_PROFILE for x, y in section]
    faces = [tuple(reversed(range(8)))]
    for ring in range(len(STAND_LEG_PROFILE) - 1):
        for i in range(8):
            a, b = ring * 8 + i, ring * 8 + (i + 1) % 8
            faces.append((a, b, b + 8, a + 8))
    faces.append(tuple((len(STAND_LEG_PROFILE) - 1) * 8 + i for i in range(8)))
    return vertices, faces


def extruded_stand_profile(profile, half_span, height, thickness, along_y=False):
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(profile, profile[1:] + profile[:1]))
    if area < 0:
        profile = tuple(reversed(profile))
    vertices = [(u * half_span, depth, v * height)
                for depth in (-thickness / 2, thickness / 2) for u, v in profile]
    if along_y:
        vertices = [(-y, x, z) for x, y, z in vertices]
    count = len(profile)
    faces = [tuple(range(count)), tuple(reversed(range(count, count * 2)))]
    faces += [(i, i + count, (i + 1) % count + count, (i + 1) % count)
              for i in range(count)]
    return vertices, faces


def stand_specifications():
    """Return (name, geometry, location, bevel) for the two yagura stands."""
    specs = []
    offset = STAND_SIZE / 2 - 0.28
    for side, x, y in (("Black", STAND_CENTER_X, -2.7), ("White", -STAND_CENTER_X, 2.7)):
        prefix = f"Stand_{side}_"
        specs.append((prefix + "Top_Blockout", box_geometry((STAND_SIZE, STAND_SIZE, STAND_THICKNESS)),
                      (x, y, STAND_TOP_Z - STAND_THICKNESS / 2), 0.12 * CM))
        for suffix, (dx, dy) in zip(("", ".001", ".002", ".003"),
                                    ((-offset, -offset), (-offset, offset),
                                     (offset, -offset), (offset, offset))):
            specs.append((prefix + "Leg_Blockout" + suffix, stand_leg_geometry(),
                          (x + dx, y + dy, FLOOR_TOP_Z), 0))
        for edge, along_y, dx, dy in (("Front", False, 0, -offset),
                                      ("Back", False, 0, offset),
                                      ("Left", True, -offset, 0),
                                      ("Right", True, offset, 0)):
            specs.append((prefix + "Apron_" + edge,
                          extruded_stand_profile(STAND_APRON_PROFILE, offset, 2.5 * CM, 0.65 * CM, along_y),
                          (x + dx, y + dy, STAND_LEG_TOP_Z - 2.5 * CM), 0.04 * CM))
            specs.append((prefix + "Stretcher_" + edge,
                          extruded_stand_profile(STAND_STRETCHER_PROFILE, offset, CM, 0.65 * CM, along_y),
                          (x + dx, y + dy, FLOOR_TOP_Z + 5.3 * CM), 0.04 * CM))
        specs.append((prefix + "Gold_Edge", box_geometry((STAND_SIZE - 0.24 * CM, 0.025, 0.05)),
                      (x, y - STAND_SIZE / 2, STAND_TOP_Z - 0.07), 0))
    return specs


def require_object_mode(scene):
    if any(obj.mode != "OBJECT" for obj in scene.objects):
        raise RuntimeError("Switch to Object Mode before updating studio geometry")


def update_stands(scene):
    """Upsert named stand components without changing the scene or current view."""
    require_object_mode(scene)
    coll = collection(scene, "ASSET_Stands")
    dark, gold = (bpy.data.materials.get(name) for name in ("Shogi_Dark_Wood", "Shogi_Gold"))
    if dark is None or gold is None:
        raise RuntimeError("Studio dark wood and gold materials are required")
    specifications = stand_specifications()
    for name, _, _, _ in specifications:
        existing = bpy.data.objects.get(name)
        if existing is not None and (scene.objects.get(name) is not existing or existing.type != "MESH"):
            raise RuntimeError("Stand component name is occupied outside this studio: " + name)
    for name, geometry, location, bevel in specifications:
        obj = scene.objects.get(name)
        if obj is None:
            obj = mesh_object(name, *geometry, coll, gold if name.endswith("Gold_Edge") else dark)
        else:
            replace_geometry(obj, geometry, location[2])
            if coll.objects.get(name) is None:
                coll.objects.link(obj)
        obj.location = location
        obj.rotation_euler = (0, 0, 0)
        modifier = obj.modifiers.get("Edge_Softening")
        if bevel:
            if modifier is None:
                modifier = obj.modifiers.new("Edge_Softening", "BEVEL")
            modifier.width, modifier.segments = bevel, 2
        elif modifier is not None:
            obj.modifiers.remove(modifier)
    scene["stand_height_cm"] = (STAND_TOP_Z - FLOOR_TOP_Z) / CM
    return scene


def floor_specifications():
    specs = [(f"Floor_Plank_Blockout_{i:02}",
              box_geometry((FLOOR_PLANK_WIDTH, FLOOR_PLANK_LENGTH, FLOOR_THICKNESS)),
              ((i - (FLOOR_PLANK_COUNT - 1) / 2) * FLOOR_PLANK_PITCH, 0,
               FLOOR_TOP_Z - FLOOR_THICKNESS / 2), 0.015)
             for i in range(FLOOR_PLANK_COUNT)]
    specs.append(("Floor_Underlay_Blockout",
                  box_geometry((FLOOR_PLANK_COUNT * FLOOR_PLANK_PITCH,
                                FLOOR_PLANK_LENGTH, FLOOR_UNDERLAY_THICKNESS)),
                  (0, 0, FLOOR_TOP_Z - FLOOR_THICKNESS - FLOOR_UNDERLAY_THICKNESS / 2), 0))
    return specs


def update_floor(scene):
    require_object_mode(scene)
    coll = collection(scene, "ASSET_Environment")
    dark = bpy.data.materials.get("Shogi_Dark_Wood")
    if dark is None:
        raise RuntimeError("Studio dark wood material is required")
    specifications = floor_specifications()
    for name, _, _, _ in specifications:
        existing = bpy.data.objects.get(name)
        if existing is not None and (scene.objects.get(name) is not existing or existing.type != "MESH"):
            raise RuntimeError("Floor component name is occupied outside this studio: " + name)
    for name, geometry, location, bevel in specifications:
        obj = scene.objects.get(name)
        if obj is None:
            obj = mesh_object(name, *geometry, coll, dark)
        else:
            replace_geometry(obj, geometry, location[2])
            if coll.objects.get(name) is None:
                coll.objects.link(obj)
        obj.location = location
        obj.rotation_euler = (0, 0, 0)
        modifier = obj.modifiers.get("Edge_Softening")
        if bevel:
            if modifier is None:
                modifier = obj.modifiers.new("Edge_Softening", "BEVEL")
            modifier.width, modifier.segments = bevel, 2
        elif modifier is not None:
            obj.modifiers.remove(modifier)
    scene["floor_top_z"] = FLOOR_TOP_Z
    return scene


def update_board_structure(scene):
    """Update studio geometry in place, preserving cameras and object identities."""
    require_object_mode(scene)
    specifications = [("Board_Blockout", box_geometry((BOARD_WIDTH, BOARD_DEPTH, BOARD_THICKNESS)),
                       -BOARD_THICKNESS / 2)]
    suffixes = ("", ".001", ".002", ".003")
    specifications += [("Board_Foot_Blockout" + suffix, foot_geometry(), FLOOR_TOP_Z)
                       for suffix in suffixes]
    missing = [name for name, _, _ in specifications
               if scene.objects.get(name) is None or scene.objects[name].type != "MESH"]
    if missing:
        raise RuntimeError("Studio structure meshes missing: " + ", ".join(missing))
    for name, geometry, z in specifications:
        replace_geometry(scene.objects[name], geometry, z)
    update_floor(scene)
    update_stands(scene)
    scene["board_thickness_cm"] = BOARD_THICKNESS_CM
    scene["foot_height_cm"] = FOOT_HEIGHT_CM
    scene["floor_top_z"] = FLOOR_TOP_Z
    scene["stand_height_cm"] = (STAND_TOP_Z - FLOOR_TOP_Z) / CM
    return scene


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def camera(name, location, target, coll):
    data = bpy.data.cameras.new(name)
    obj = bpy.data.objects.new(name, data)
    coll.objects.link(obj)
    obj.location = location
    data.type = "ORTHO"
    data.ortho_scale = 19
    data.clip_end = 200
    aim(obj, target)
    return obj


def fit_preview_camera(scene):
    """Frame the board body, pieces, and stand tops with 10% margin."""
    preview = scene.objects.get("Camera_Game_Preview")
    if preview is None or preview.type != "CAMERA" or preview.data.type != "ORTHO":
        raise RuntimeError("Camera_Game_Preview must be an orthographic camera")
    for view_layer in scene.view_layers:
        view_layer.update()
    rotation = preview.matrix_world.to_quaternion()
    horizontal = rotation @ Vector((1, 0, 0))
    vertical = rotation @ Vector((0, 1, 0))
    points = [obj.matrix_world @ Vector(corner)
              for obj in scene.objects
              if obj.type == "MESH" and (obj.name == "Board_Blockout"
                  or obj.name.startswith(("Board_Grid_", "Piece_"))
                  or (obj.name.startswith("Stand_") and "_Top_Blockout" in obj.name))
              for corner in obj.bound_box]
    if not points:
        raise RuntimeError("No studio meshes to frame")
    xs = [point.dot(horizontal) for point in points]
    ys = [point.dot(vertical) for point in points]
    center_x, center_y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    position = preview.matrix_world.translation
    position += horizontal * (center_x - position.dot(horizontal))
    position += vertical * (center_y - position.dot(vertical))
    preview.matrix_world.translation = position
    aspect = (scene.render.resolution_x * scene.render.pixel_aspect_x
              / (scene.render.resolution_y * scene.render.pixel_aspect_y))
    width, height = max(xs) - min(xs), max(ys) - min(ys)
    horizontal_fit = preview.data.sensor_fit == "HORIZONTAL" or (
        preview.data.sensor_fit == "AUTO" and aspect >= 1)
    preview.data.ortho_scale = (max(width, height * aspect) if horizontal_fit
                                else max(height, width / aspect)) * 1.1
    return preview


def configure_game_camera(scene):
    """Set a 65-degree front elevation and fit without changing the user's view."""
    preview = scene.objects.get("Camera_Game_Preview")
    if preview is None or preview.type != "CAMERA":
        raise RuntimeError("Camera_Game_Preview must exist")
    elevation = math.radians(65)
    preview.data.type = "ORTHO"
    preview.location = (0, -22 * math.cos(elevation), 22 * math.sin(elevation))
    aim(preview, (0, 0, 0))
    return fit_preview_camera(scene)


def create_studio():
    scene = bpy.data.scenes.get(SCENE_NAME)
    if scene and len(scene.objects):
        raise RuntimeError("Studio already exists. Open it instead of running setup again.")
    if scene is None:
        scene = bpy.data.scenes.new(SCENE_NAME)
    bpy.context.window.scene = scene
    scene.unit_settings.system = "NONE"
    scene.unit_settings.scale_length = 1
    scene["asset_stage"] = "BLOCKOUT: layout and pipeline setup, not final artwork"
    scene["coordinates"] = "Cell width=1, depth=(9.6*36/33-0.6)/9; board top Z=0; piece forward +Y; glTF Y-up"
    scene["cell_width"] = CELL_WIDTH
    scene["cell_depth"] = CELL_DEPTH
    scene["board_width"] = BOARD_WIDTH
    scene["board_depth"] = BOARD_DEPTH
    scene["art_direction"] = "Warm wood, dark lacquer, gold, sakura, sunset; 2D distant scenery and characters"

    board = collection(scene, "ASSET_Board")
    pieces = collection(scene, "ASSET_Pieces")
    stands = collection(scene, "ASSET_Stands")
    environment = collection(scene, "ASSET_Environment")
    collection(scene, "ASSET_Props")
    preview = collection(scene, "PREVIEW_Cameras_Lights")
    guides = collection(scene, "GUIDES_Not_Exported")
    wood = material("Shogi_Warm_Wood", (0.68, 0.39, 0.13))
    piece_mat = material("Shogi_Piece_Wood", (0.85, 0.62, 0.30), 0.52)
    dark = material("Shogi_Dark_Wood", (0.12, 0.035, 0.02), 0.4)
    ink = material("Shogi_Ink", (0.015, 0.008, 0.006))
    gold = material("Shogi_Gold", (0.65, 0.36, 0.08), 0.3, 0.65)

    box("Board_Blockout", (0, 0, -BOARD_THICKNESS / 2),
        (BOARD_WIDTH, BOARD_DEPTH, BOARD_THICKNESS), board, wood, 0.06)
    for x in (-3.7, 3.7):
        for y in (-3.7, 3.7):
            foot = mesh_object("Board_Foot_Blockout", *foot_geometry(), board, wood)
            foot.location = (x, y * BOARD_DEPTH / BOARD_WIDTH, FLOOR_TOP_Z)
            modifier = foot.modifiers.new("Edge_Softening", "BEVEL")
            modifier.width = 0.12
            modifier.segments = 2
    for i in range(10):
        value = i - 4.5
        box(f"Board_Grid_X_{i:02}", (value * CELL_WIDTH, 0, 0.006), (0.014, 9 * CELL_DEPTH, 0.008), board, ink)
        box(f"Board_Grid_Y_{i:02}", (0, value * CELL_DEPTH, 0.006), (9 * CELL_WIDTH, 0.014, 0.008), board, ink)

    outline = [(-0.32, -0.4), (0.32, -0.4), (0.28, 0.23), (0, 0.45), (-0.28, 0.23)]
    vertices = [(x, y, 0) for x, y in outline]
    vertices += [(x, y, 0.12 + (0.45 - y) * 0.06) for x, y in outline]
    faces = [(4, 3, 2, 1, 0), (5, 6, 7, 8, 9)]
    faces += [(i, (i + 1) % 5, (i + 1) % 5 + 5, i + 5) for i in range(5)]
    sample = mesh_object("Piece_Blockout_Black_00", vertices, faces, pieces, piece_mat)
    sample["asset_stage"] = "Unlettered placeholder; not a finished shogi piece"
    modifier = sample.modifiers.new("Edge_Softening", "BEVEL")
    modifier.width = 0.018
    modifier.segments = 2
    positions = [(x, -4) for x in range(-4, 5)] + [(-3, -3), (3, -3)] + [(x, -2) for x in range(-4, 5)]
    for side in ("Black", "White"):
        for index, (x, y) in enumerate(positions):
            if side == "Black" and index == 0:
                obj = sample
            else:
                obj = sample.copy()
                pieces.objects.link(obj)
            obj.name = f"Piece_Blockout_{side}_{index:02}"
            obj.location = ((x if side == "Black" else -x) * CELL_WIDTH,
                            (y if side == "Black" else -y) * CELL_DEPTH, 0.025)
            obj.rotation_euler.z = 0 if side == "Black" else math.pi

    update_board_structure(scene)
    embedded_materials = bpy.data.texts.get("environment_materials.py")
    if embedded_materials is not None:
        embedded_materials.as_module().apply_environment_materials(scene)
    else:
        setup_path = Path(__file__)
        if not setup_path.is_file():
            setup_path = Path(bpy.path.abspath(bpy.context.space_data.text.filepath))
        material_script = setup_path.with_name("environment_materials.py")
        runpy.run_path(str(material_script))["apply_environment_materials"](scene)

    main_camera = camera("Camera_Game_Preview", (0, -14, 17), (0, 0, -0.4), preview)
    scene.camera = main_camera
    overhead = camera("Camera_Overhead_Check", (0, 0, 22), (0, 0, 0), preview)
    overhead.data.ortho_scale = 17
    for name, location, color, power, size in (
        ("Light_Warm_Key", (-6, -4, 10), (1, 0.72, 0.43), 2200, 8),
        ("Light_Sunset_Rim", (5, 6, 7), (1, 0.39, 0.21), 1800, 7),
        ("Light_Soft_Fill", (4, -2, 10), (0.66, 0.72, 1), 1200, 9),
    ):
        data = bpy.data.lights.new(name, "AREA")
        data.energy, data.color, data.shape, data.size = power, color, "DISK", size
        obj = bpy.data.objects.new(name, data)
        preview.objects.link(obj)
        obj.location = location
        aim(obj, (0, 0, 0))

    world = bpy.data.worlds.new("Shogi_Preview_World")
    world.use_nodes = True
    background = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if background is None:
        background = world.node_tree.nodes.new("ShaderNodeBackground")
        output = world.node_tree.nodes.new("ShaderNodeOutputWorld")
        world.node_tree.links.new(background.outputs["Background"], output.inputs["Surface"])
    background.inputs["Color"].default_value = (0.09, 0.045, 0.12, 1)
    background.inputs["Strength"].default_value = 0.45
    scene.world = world
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = "//renders/setup-preview.png"
    scene.view_settings.view_transform = "AgX"
    scene.render.fps = 30
    scene.frame_start, scene.frame_end = 1, 120

    anchor = bpy.data.objects.new("Board_Top_Origin", None)
    guides.objects.link(anchor)
    anchor.empty_display_size = 0.6
    bpy.context.view_layer.update()
    configure_game_camera(scene)
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.camera = main_camera
            area.spaces.active.region_3d.view_rotation = main_camera.rotation_euler.to_quaternion()
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.overlay.show_overlays = False
            area.spaces.active.shading.type = "MATERIAL"
    return scene


if __name__ == "__main__":
    create_studio()
