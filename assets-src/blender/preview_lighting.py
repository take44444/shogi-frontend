import bpy
from mathutils import Vector


PREVIEW_LIGHTING = {
    'engine': 'CYCLES', 'samples': 32, 'denoise': True,
    'view_transform': 'AgX', 'look': 'None', 'exposure': 0.0,
    'world_color': (0.65, 0.67, 0.70), 'world_strength': 0.34,
    'lights': (
        {'name': 'Preview_Key', 'color': (1.0, 0.973, 0.94),
         'watts': 1900, 'position': (-6, -4, 10), 'size': 6},
        {'name': 'Preview_Fill', 'color': (0.88, 0.91, 1.0),
         'watts': 350, 'position': (4, -2, 10), 'size': 7},
    ),
}


def apply_preview_lighting(scene, scale=1.0, collection=None):
    lights = [obj for obj in scene.objects if obj.type == 'LIGHT']
    collections = [scene.collection, *scene.collection.children_recursive]
    for obj in lights:
        for owner in collections:
            if obj.name in owner.objects:
                owner.objects.unlink(obj)
    world = bpy.data.worlds.new('Preview_Neutral_World')
    world.use_nodes = True
    world.node_tree.nodes.clear()
    background = world.node_tree.nodes.new('ShaderNodeBackground')
    output = world.node_tree.nodes.new('ShaderNodeOutputWorld')
    world.node_tree.links.new(background.outputs['Background'], output.inputs['Surface'])
    background.inputs['Color'].default_value = (*PREVIEW_LIGHTING['world_color'], 1)
    background.inputs['Strength'].default_value = PREVIEW_LIGHTING['world_strength']
    scene.world = world
    destination = collection if collection is not None else scene.collection
    for recipe in PREVIEW_LIGHTING['lights']:
        light = bpy.data.lights.new(recipe['name'], 'AREA')
        light.energy = recipe['watts'] * scale ** 2
        light.color = recipe['color']
        light.shape = 'DISK'
        light.size = recipe['size'] * scale
        obj = bpy.data.objects.new(recipe['name'], light)
        destination.objects.link(obj)
        obj.location = Vector(recipe['position']) * scale
        obj.rotation_euler = (-obj.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.engine = PREVIEW_LIGHTING['engine']
    scene.cycles.samples = PREVIEW_LIGHTING['samples']
    scene.cycles.use_denoising = PREVIEW_LIGHTING['denoise']
    scene.view_settings.view_transform = PREVIEW_LIGHTING['view_transform']
    scene.view_settings.look = PREVIEW_LIGHTING['look']
    scene.view_settings.exposure = PREVIEW_LIGHTING['exposure']
    scene.view_settings.gamma = 1
