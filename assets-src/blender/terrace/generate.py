import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from environment_materials import wood_material, wood_uvs

CM = 9.6 / 33
FLOOR = -25 * CM
WIDTH, DEPTH = 288, 336
GROUPS = {}
RAILINGS = {
    'Back': ((-144, 168), (144, 168)),
    'Right': ((144, 168), (144, -168)),
}
POST_CAP_TOP = 63
LANTERN_LAYOUT = [
    {'name': f'Terrace_Post_Lantern_{i+1}', 'railing': side, 'postIndex': index}
    for i, (side, index) in enumerate((('Back', 1), ('Back', 3), ('Back', 5), ('Right', 1), ('Right', 3), ('Right', 5)))
] + [
    {'name': f'Terrace_Floor_Lantern_{i+1}', 'positionCm': position}
    for i, position in enumerate(((-120, -144), (120, -144)))
]


def railing_post(side, index):
    start, end = RAILINGS[side]
    count = round(math.dist(start, end) / 48)
    return tuple(a + (b-a) * index/count for a, b in zip(start, end))


def material(name, color, roughness=.4, metallic=0, emission=0):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    shader = result.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    if emission:
        shader.inputs['Emission Color'].default_value = (*color, 1)
        shader.inputs['Emission Strength'].default_value = emission
    return result


def register(obj, group, mat):
    obj.data.materials.append(mat)
    GROUPS.setdefault(group, []).append(obj)
    return obj


def box(group, center, size, mat, bevel=.08):
    x, y, z = [v * CM for v in size]
    vertices = [(a*x/2, b*y/2, c*z/2) for c in (-1, 1) for b in (-1, 1) for a in (-1, 1)]
    faces = [(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(0,4,6,2),(1,3,7,5)]
    mesh = bpy.data.meshes.new(group)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(group, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * CM for v in center)
    register(obj, group, mat)
    wood_uvs(obj)
    if bevel:
        modifier = obj.modifiers.new('Crafted_edges', 'BEVEL')
        modifier.width, modifier.segments = bevel * CM, 2
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    return obj


def path(group, points, radius, mat):
    curve = bpy.data.curves.new(group, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius * CM
    curve.bevel_resolution = 2
    spline = curve.splines.new('POLY')
    spline.points.add(len(points)-1)
    for vertex, point in zip(spline.points, points):
        vertex.co = (*[v * CM for v in point], 1)
    obj = bpy.data.objects.new(group, curve)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    obj.select_set(False)
    return register(obj, group, mat)


def lantern(name, x, y, base, dark, gold, paper):
    box(name, (x,y,base+1.5), (21,21,3), dark)
    box(name, (x,y,base+4), (18,18,2), gold)
    box(name, (x,y,base+17), (15,15,24), paper, .15)
    for dx in (-8,8):
        for dy in (-8,8):
            box(name, (x+dx,y+dy,base+17), (1.2,1.2,25), dark)
    for z in (7,12,22,28):
        for direction in (0,1):
            for edge in (-8,8):
                box(name, (x if direction else x+edge,y+edge if direction else y,base+z), (17 if direction else .65,.65 if direction else 17,.65), dark, .03)
    box(name, (x,y,base+30), (20,20,2), gold)
    box(name, (x,y,base+32), (24,24,2), dark)
    for height, span in ((33.3,21),(34.4,16),(35.4,10),(36.1,4)):
        box(name, (x,y,base+height), (span,span,1.2), dark, .12)
    return {'name': name, 'position': [x*CM,(base+17)*CM,-y*CM], 'color': '#ff985f', 'intensity': 290, 'distance': 0, 'decay': 2, 'sizeCm': [18,35]}


def railing(side, dark, gold):
    group = f'Terrace_Railing_{side}'
    start, end = RAILINGS[side]
    length = math.dist(start,end)
    count = round(length/48)
    dx,dy = (end[0]-start[0])/count,(end[1]-start[1])/count
    along_x = abs(dx) > abs(dy)
    for i in range(count+1):
        if side == 'Right' and i == 0:
            continue
        x,y = start[0]+i*dx,start[1]+i*dy
        box(group,(x,y,-25+43),(6,6,86),dark,.25)
        for height in (8,78,87):
            box(group,(x,y,-25+height),(7.8,7.8,2),gold,.12)
        if not any(lamp.get('railing') == side and lamp['postIndex'] == i for lamp in LANTERN_LAYOUT):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12,ring_count=6,radius=3.7*CM,location=(x*CM,y*CM,66*CM))
            register(bpy.context.object,group,gold)
            bpy.context.object.select_set(False)
    for i in range(count):
        x,y = start[0]+(i+.5)*dx,start[1]+(i+.5)*dy
        span = math.hypot(dx,dy)
        for h,thick in ((13,4),(36,2.4),(76,5)):
            box(group,(x,y,-25+h),(span if along_x else 4,4 if along_x else span,thick),gold if h == 76 else dark,.15)
        for j in range(1,8):
            offset = (j/8-.5)*span
            box(group,(x+offset if along_x else x,y if along_x else y+offset,-25+53),(1,1,35),gold,.06)
        points=[]
        for step in range(17):
            t=step/16
            offset=(t-.5)*(span-6)
            points.append((x+offset if along_x else x,y if along_x else y+offset,-25+43+17*math.sin(math.pi*t)))
        path(group,points,.65,gold)


def build():
    current = Path(bpy.data.filepath).resolve() if bpy.data.filepath else None
    if current and current != (HERE / 'terrace.blend').resolve():
        raise RuntimeError('Run the terrace generator in an isolated Blender process, not an open project')
    if bpy.data.is_dirty and bpy.context.scene.name != 'Terrace_Environment':
        raise RuntimeError('The active Blender scene has unsaved changes; run in an isolated process')
    GROUPS.clear()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.name='Terrace_Environment'
    floor=wood_material('Terrace_Polished_Rosewood',{'color':(.29,.135,.093),'roughness':.22,'seed':67})
    shader=floor.node_tree.nodes.get('Principled BSDF') or next(n for n in floor.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    shader.inputs['Coat Weight'].default_value=.6
    shader.inputs['Coat Roughness'].default_value=.16
    dark=wood_material('Terrace_Dark_Wood',{'color':(.20,.105,.075),'roughness':.34,'seed':91})
    gold=material('Terrace_Brushed_Gold',(.68,.40,.12),.27,.72)
    paper=material('Terrace_Lantern_Paper',(1,.40,.20),.65,emission=3)
    shoji=material('Terrace_Shoji_Paper',(.92,.86,.73),.85,emission=.45)
    inner=material('Terrace_Interior_Glow',(1,.40,.20),.8,emission=1.2)
    for column in range(WIDTH//12):
        x=-WIDTH/2+(column+.5)*12
        joints=[-DEPTH/2, *range(-126+(column%2)*42,168,84), DEPTH/2]
        for a,b in zip(joints,joints[1:]):
            box('Terrace_Floor_Planks',(x,(a+b)/2,-25-.65),(11.93,b-a-.07,1.3),floor,.045)
    box('Terrace_Floor_Foundation',(0,0,-26.8),(WIDTH,DEPTH,2.2),dark,.1)
    for panel in range(4):
        y=-126+panel*84
        group=f'Terrace_Shoji_{panel+1}'
        box(group,(-144,y,65),(3,82.8,180),shoji,.14)
        box(group,(-145.8,y,66),(1,80,174),inner,.05)
        for edge in (-41.6,41.6):
            box(group,(-141.9,y+edge,65),(4.3,2.2,183),dark,.12)
        for h in (-24,155):
            box(group,(-141.8,y,h),(4.5,84,3.3),dark,.12)
        for offset in (-30,-15,0,15,30):
            box(group,(-141.4,y+offset,65),(1,0.65,176),dark,.03)
        for h in range(-9,155,15):
            box(group,(-141.4,y,h),(1,80,.65),dark,.03)
    for y in (-168,168):
        box('Terrace_Door_Beams',(-144,y,68),(9,9,190),dark,.2)
    for h in (-26,158):
        box('Terrace_Door_Beams',(-144,0,h),(10,344,7),dark,.2)
    for side in RAILINGS:
        railing(side,dark,gold)
    lamps=[]
    for placement in LANTERN_LAYOUT:
        mounted = 'railing' in placement
        x,y = railing_post(placement['railing'],placement['postIndex']) if mounted else placement['positionCm']
        base = POST_CAP_TOP if mounted else -25
        light = lantern(placement['name'],x,y,base,dark,gold,paper)
        if mounted:
            light['mount'] = {'railing': f"Terrace_Railing_{placement['railing']}", 'postIndex': placement['postIndex']}
        lamps.append(light)
    for name, objects in GROUPS.items():
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objects: obj.select_set(True)
        bpy.context.view_layer.objects.active=objects[0]
        bpy.ops.object.join()
        objects[0].name=name
    scene['centimeters_to_world']=CM
    scene['floor_height_cm']=-25
    scene['room_dimensions_cm']=[WIDTH,DEPTH,180]
    blend=HERE/'terrace.blend'
    bpy.ops.wm.save_as_mainfile(filepath=str(blend),check_existing=False)
    target=ROOT/'public/models/environment/terrace.glb'
    target.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',export_yup=True,export_cameras=False,export_lights=False,export_extras=True)
    recipe={'version':1,'asset':'/models/environment/terrace.glb','centimetersToWorld':CM,'boardWidthCm':33,'floorHeight':FLOOR,'roomCm':{'width':WIDTH,'depth':DEPTH,'doorHeight':180,'railingHeight':90},'plankCm':{'width':12,'length':84,'seam':.07},'floorMaterial':{'name':floor.name,'roughness':.22,'clearcoat':.6,'clearcoatRoughness':.16},'lanterns':lamps,'doorLights':[{'position':[-39,12,z],'color':'#ffb184','intensity':180,'distance':40,'decay':2} for z in (-30,0,30)],'meshGroups':list(GROUPS),'roomCamera':{'position':[91,56,112],'target':[-3,7,-7],'fov':47}}
    (HERE/'terrace.json').write_text(json.dumps(recipe,indent=2)+'\n')
    (target.parent/'terrace.json').write_text(json.dumps(recipe,indent=2)+'\n')
    print(json.dumps({'blend':str(blend),'glb':str(target),'groups':len(GROUPS),'lanterns':len(lamps),'floorHeight':FLOOR}))


if __name__=='__main__':
    build()
