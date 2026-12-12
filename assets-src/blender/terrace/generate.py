import json
import math
from pathlib import Path
import sys
import tempfile

import numpy as np

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from environment_materials import png, wood_material, wood_uvs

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
    for i, (side, index) in enumerate((('Back', 1), ('Back', 3), ('Back', 5), ('Right', 1), ('Right', 3), ('Right', 5), ('Right', 7)))
] + [
    {'name': f'Terrace_Floor_Lantern_{i+1}', 'positionCm': position}
    for i, position in enumerate(((-120, -144), (120, -144)))
]


def railing_post(side, index):
    start, end = RAILINGS[side]
    count = round(math.dist(start, end) / CRAFT['railing']['anchorPitch'])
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


CRAFT = {
    'lantern': {'footprint': 24, 'height': 36.7},
    'railing': {'anchorPitch': 48, 'capTop': POST_CAP_TOP},
    'materials': {'lacquerRoughness': .24, 'goldRoughness': .28, 'paperRoughness': .72},
}


def mesh_part(group, vertices, faces, mat, smooth=False):
    mesh = bpy.data.meshes.new(group)
    mesh.from_pydata([tuple(value * CM for value in vertex) for vertex in vertices], [], faces)
    mesh.update()
    obj = bpy.data.objects.new(group, mesh)
    bpy.context.scene.collection.objects.link(obj)
    register(obj, group, mat)
    for face in mesh.polygons:
        face.use_smooth = smooth
    wood_uvs(obj)
    return obj


def turned(group, x, y, profile, mat):
    segments = 20
    vertices = [(x + radius * math.cos(i * math.tau / segments),
                 y + radius * math.sin(i * math.tau / segments), height)
                for height, radius in profile for i in range(segments)]
    faces = [(ring * segments + i, ring * segments + (i+1) % segments,
              (ring+1) * segments + (i+1) % segments, (ring+1) * segments + i)
             for ring in range(len(profile)-1) for i in range(segments)]
    faces += [tuple(reversed(range(segments))), tuple((len(profile)-1)*segments+i for i in range(segments))]
    return mesh_part(group, vertices, faces, mat, True)


def handrail(group, x, y, span, along_x, dark, gold):
    profile = [(-2.5,-2),(-3,-1.5),(-3,-.6),(-2.65,-.35),(-2.65,.3),
               (-3.25,.65),(-3.25,1.35),(-2.5,2),(2.5,2),(3.25,1.35),
               (3.25,.65),(2.65,.3),(2.65,-.35),(3,-.6),(3,-1.5),(2.5,-2)]
    def section(points, mat):
        vertices = []
        for end in (-span/2,span/2):
            for across,height in points:
                join = end + (across if end > 0 else 0)
                vertices.append((x + (join if along_x else across), y + (across if along_x else join), 51+height))
        n=len(points)
        faces=[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
        faces += [tuple(reversed(range(n))),tuple(range(n,2*n))]
        if along_x:
            faces=[tuple(reversed(face)) for face in faces]
        mesh_part(group,vertices,faces,mat)
    section(profile,dark)
    for edge in (-2.82,2.82):
        section([(edge-.11,.33),(edge-.11,.57),(edge+.11,.57),(edge+.11,.33)],gold)


def paper_material():
    mat = material('Terrace_Lantern_Washi', (1,.40,.20), CRAFT['materials']['paperRoughness'], emission=3)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes.get('Principled BSDF')
    rng = np.random.default_rng(284)
    size = 512
    fy = np.fft.fftfreq(size)[:,None]
    fx = np.fft.rfftfreq(size)[None,:]

    def fibers(width, length):
        spectrum=np.fft.rfft2(rng.standard_normal((size,size)))
        field=np.fft.irfft2(spectrum*np.exp(-2*math.pi**2*((fx*width)**2+(fy*length)**2)),s=(size,size))
        return field/field.std()

    grain=.035*fibers(1.2,18)+.022*fibers(18,1.2)+.014*fibers(12,12)
    linear=np.clip(np.array([1,.40,.20])[None,None,:]*(.95+grain[:,:,None]),0,1)
    color=np.where(linear<=.0031308,linear*12.92,1.055*linear**(1/2.4)-.055)
    roughness=np.repeat(np.clip(.72+grain,.62,.82)[:,:,None],3,axis=2)
    with tempfile.TemporaryDirectory(prefix='shogi-washi-') as directory:
        for role, pixels in (('Color',color),('Roughness',roughness)):
            path=Path(directory)/(role+'.png')
            png(path,np.rint(pixels*255).astype(np.uint8))
            image=bpy.data.images.load(str(path),check_existing=False)
            image.name='Terrace_Washi_'+role
            image.colorspace_settings.name='sRGB' if role=='Color' else 'Non-Color'
            image.pack()
            texture=nodes.new('ShaderNodeTexImage')
            texture.image=image
            links.new(texture.outputs['Color'],shader.inputs['Base Color' if role=='Color' else 'Roughness'])
            if role=='Color':
                links.new(texture.outputs['Color'],shader.inputs['Emission Color'])
    return mat


def gold_material():
    mat=material('Terrace_Aged_Gold',(.68,.40,.12),CRAFT['materials']['goldRoughness'],.78)
    rng=np.random.default_rng(98)
    size=256
    fx=np.fft.rfftfreq(size)[None,:]
    fy=np.fft.fftfreq(size)[:,None]
    field=np.fft.irfft2(np.fft.rfft2(rng.standard_normal((size,size)))*np.exp(-2*math.pi**2*16*(fx**2+fy**2)),s=(size,size))
    values=np.clip(CRAFT['materials']['goldRoughness']+.012*field/field.std(),0,1)
    with tempfile.TemporaryDirectory(prefix='shogi-gold-') as directory:
        path=Path(directory)/'Roughness.png'
        png(path,np.rint(np.repeat(values[:,:,None],3,axis=2)*255).astype(np.uint8))
        image=bpy.data.images.load(str(path),check_existing=False)
        image.name='Terrace_Gold_Roughness'
        image.colorspace_settings.name='Non-Color'
        image.pack()
        texture=mat.node_tree.nodes.new('ShaderNodeTexImage')
        texture.image=image
        mat.node_tree.links.new(texture.outputs['Color'],mat.node_tree.nodes.get('Principled BSDF').inputs['Roughness'])
    return mat


def lantern_roof(name,x,y,base,dark,gold):
    profile=[(.07,35.2),(.18,34.6),(.34,33.4),(.52,31.95),(.70,30.95),(.84,30.65),(.94,30.85),(1,31.25)]
    perimeter=[]
    for side in range(4):
        for i in range(8):
            t=-1+i/4
            perimeter.append(((1,t),( -t,1),(-1,-t),(t,-1))[side])
    n=len(perimeter)
    half=CRAFT['lantern']['footprint']/2
    vertices=[]
    for underside in (False,True):
        for radius,height in profile:
            for u,v in perimeter:
                corner=(min(abs(u),abs(v))**4)*radius**5*1.05
                vertices.append((x+u*half*radius,y+v*half*radius,base+height+corner-(.65 if underside else 0)))
    rings=len(profile)
    faces=[]
    for layer in range(2):
        start=layer*rings*n
        for ring in range(rings-1):
            for i in range(n):
                face=(start+ring*n+i,start+ring*n+(i+1)%n,start+(ring+1)*n+(i+1)%n,start+(ring+1)*n+i)
                faces.append(face if layer else tuple(reversed(face)))
    for i in range(n):
        faces.append(((rings-1)*n+i,(rings-1)*n+(i+1)%n,(2*rings-1)*n+(i+1)%n,(2*rings-1)*n+i))
    faces += [tuple(range(n)),tuple(reversed([rings*n+i for i in range(n)]))]
    obj=mesh_part(name,vertices,faces,dark,True)
    obj['component']='curved_hip_roof'
    eave=[(x+u*half,y+v*half,base+31.25+min(abs(u),abs(v))**4*1.05-.1) for u,v in perimeter]
    path(name,eave+[eave[0]],.13,gold)
    for u,v in ((-1,-1),(-1,1),(1,-1),(1,1)):
        path(name,[(x+u*half*r,y+v*half*r,base+h+r**5*1.05+.06) for r,h in profile],.14,gold)
    turned(name,x,y,[(base+35.1,.75),(base+35.35,1.1),(base+35.7,.9),(base+36.05,.7),(base+CRAFT['lantern']['height'],0)],gold)


def lantern(name, x, y, base, dark, gold, paper):
    box(name,(x,y,base+.65),(21,21,1.3),dark,.14)
    box(name,(x,y,base+1.5),(20,20,.4),gold,.06)
    box(name,(x,y,base+2.6),(18.5,18.5,1.8),dark,.16)
    box(name,(x,y,base+4.25),(17.5,17.5,1.5),gold,.10)
    box(name,(x,y,base+5.3),(18.7,18.7,.65),dark,.10)
    body=box(name,(x,y,base+17.25),(15.3,15.3,22.5),paper,.10)
    for polygon in body.data.polygons:
        axes=[axis for axis in range(3) if axis!=max(range(3),key=lambda axis:abs(polygon.normal[axis]))]
        for loop in polygon.loop_indices:
            vertex=body.data.vertices[body.data.loops[loop].vertex_index].co
            body.data.uv_layers.active.data[loop].uv=tuple(vertex[axis]/(22.5*CM if axis==2 else 15.3*CM)+.5 for axis in axes)
    for dx in (-8,8):
        for dy in (-8,8):
            box(name,(x+dx,y+dy,base+17),(1.15,1.15,24.4),dark,.12)
            for h in (6.2,27.8):
                box(name,(x+dx,y+dy,base+h),(1.45,1.45,.65),gold,.07)
    for direction in (0,1):
        for edge in (-8,8):
            for height,thick in ((6,.8),(9,.55),(24.8,.55),(28.7,1)):
                box(name,(x if direction else x+edge,y+edge if direction else y,base+height),
                    (17 if direction else .65,.65 if direction else 17,thick),dark,.06)
            for offset in (-4,4):
                box(name,(x+offset if direction else x+edge,y+edge if direction else y+offset,base+17),
                    (.45,.45,15.5),dark,.035)
            points=[(-2,24.8),(0,22.5),(2,24.8),(0,27.1),(-2,24.8)]
            path(name,[(x+t if direction else x+edge,y+edge if direction else y+t,base+h) for t,h in points],.20,gold)
    box(name,(x,y,base+29.3),(18.5,18.5,.9),dark,.12)
    box(name,(x,y,base+29.95),(19,19,.35),gold,.06)
    lantern_roof(name,x,y,base,dark,gold)
    return {'name': name, 'position': [x*CM,(base+17)*CM,-y*CM], 'color': '#ff873f', 'intensity': 290, 'distance': 0, 'decay': 2, 'sizeCm': [18,35]}


def railing(side, dark, gold):
    group = f'Terrace_Railing_{side}'
    start, end = RAILINGS[side]
    length = math.dist(start,end)
    along_x = start[1] == end[1]
    posts = [railing_post(side, lamp['postIndex']) for lamp in LANTERN_LAYOUT if lamp.get('railing') == side]
    for x,y in posts:
        box(group,(x,y,18),(6,6,86),dark,.25)
        for z,span,height in ((-23.8,8,2.4),(-21.8,7,1.2),(-17.5,7.4,1.3),(53.2,7.2,1.2),(57.8,7.3,1.5),(60.6,8.2,1),(62,8.8,2)):
            box(group,(x,y,z),(span,span,height),gold,.13)
    x,y = (start[0]+end[0])/2,(start[1]+end[1])/2
    handrail(group,x,y,length,along_x,dark,gold)
    for height,thick in ((-12,4),(11,3)):
        box(group,(x+1,y,height) if along_x else (x,y-1,height),
            (length+2,4,thick) if along_x else (4,length-2,thick),dark,.16)
    for first,second in zip(posts,posts[1:]):
        x,y = (first[0]+second[0])/2,(first[1]+second[1])/2
        span = math.dist(first,second)
        def point(offset,height):
            return (x+offset if along_x else x,y if along_x else y+offset,height)
        for sign in (-1,1):
            points=[]
            for step in range(33):
                t=step/32
                points.append(point((t-.5)*(span-8),29+sign*12*math.sin(math.pi*t)))
            path(group,points,.62,gold)
        path(group,[point(-4.2,29),point(0,35.1),point(4.2,29),point(0,22.9),point(-4.2,29)],.48,gold)
        for lower,upper in ((17,22.9),(35.1,41)):
            path(group,[point(0,lower),point(0,upper)],.43,gold)
        for offset in (-(span/2-4),span/2-4):
            path(group,[point(offset,12.5),point(offset,29),point(offset,48.7)],.43,gold)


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
    floor=wood_material('Terrace_Polished_Rosewood',{'color':(.235,.083,.052),'roughness':.38,'seed':67})
    shader=floor.node_tree.nodes.get('Principled BSDF') or next(n for n in floor.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    shader.inputs['Coat Weight'].default_value=.28
    shader.inputs['Coat Roughness'].default_value=.34
    dark=wood_material('Terrace_Dark_Wood',{'color':(.20,.105,.075),'roughness':.34,'seed':91})
    lacquer=wood_material('Terrace_Lacquered_Wood',{'color':(.092,.037,.026),'roughness':CRAFT['materials']['lacquerRoughness'],'seed':93})
    lacquer.node_tree.nodes.get('Principled BSDF').inputs['Coat Weight'].default_value=.42
    gold=gold_material()
    paper=paper_material()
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
        railing(side,lacquer,gold)
    lamps=[]
    for placement in LANTERN_LAYOUT:
        mounted = 'railing' in placement
        x,y = railing_post(placement['railing'],placement['postIndex']) if mounted else placement['positionCm']
        base = POST_CAP_TOP if mounted else -25
        light = lantern(placement['name'],x,y,base,lacquer,gold,paper)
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
    for path in (Path(__file__), HERE.parent/'environment_materials.py', HERE.parent/'wood_chroma.py'):
        existing=bpy.data.texts.get(path.name)
        if existing:bpy.data.texts.remove(existing)
        text=bpy.data.texts.load(str(path))
        text.filepath='//'+('' if path.parent==HERE else '../')+path.name
        text.use_fake_user=True
    blend=HERE/'terrace.blend'
    bpy.ops.wm.save_as_mainfile(filepath=str(blend),check_existing=False)
    target=ROOT/'public/models/environment/terrace.glb'
    target.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',export_yup=True,export_cameras=False,export_lights=False,export_extras=True)
    recipe={'version':1,'asset':'/models/environment/terrace.glb','centimetersToWorld':CM,'boardWidthCm':33,'floorHeight':FLOOR,'roomCm':{'width':WIDTH,'depth':DEPTH,'doorHeight':180,'railingHeight':90},'plankCm':{'width':12,'length':84,'seam':.07},'craft':CRAFT,'floorMaterial':{'name':floor.name,'roughness':.38,'clearcoat':.28,'clearcoatRoughness':.34},'lanterns':lamps,'doorLights':[{'position':[-39,12,z],'color':'#ff9d60','intensity':180,'distance':40,'decay':2} for z in (-30,0,30)],'meshGroups':list(GROUPS),'roomCamera':{'position':[91,56,112],'target':[-3,7,-7],'fov':47}}
    (HERE/'terrace.json').write_text(json.dumps(recipe,indent=2)+'\n')
    (target.parent/'terrace.json').write_text(json.dumps(recipe,indent=2)+'\n')
    print(json.dumps({'blend':str(blend),'glb':str(target),'groups':len(GROUPS),'lanterns':len(lamps),'floorHeight':FLOOR}))


if __name__=='__main__':
    build()
