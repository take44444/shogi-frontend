import json
import math
from pathlib import Path
import runpy

import bpy
from mathutils import Vector

ROOT = Path(bpy.path.abspath(__file__)).resolve().parent
EXPORT = ROOT.parents[3] / "public/models/pieces/ichiji"
apply_preview_lighting = runpy.run_path(str(ROOT.parents[1] / "preview_lighting.py"))["apply_preview_lighting"]
import importlib.util

spec = importlib.util.spec_from_file_location("ichiji_lettering", ROOT / "lettering.py")
lettering = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lettering)
surface_spec = importlib.util.spec_from_file_location("ichiji_surface", ROOT / "surface.py")
surface = importlib.util.module_from_spec(surface_spec)
surface_spec.loader.exec_module(surface)
import numpy as np
wood_chroma = runpy.run_path(str(ROOT.parents[1] / "wood_chroma.py"))
from mathutils.geometry import delaunay_2d_cdt
from mathutils import Vector as V2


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
    bevel = body.modifiers.new("Rounded exterior edges", "BEVEL")
    bevel.width, bevel.segments = profile["bevel"], 5
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    body.select_set(False)
    body["shape_profile"] = piece["shapeProfile"]
    return body


def generated_image(name, data, color_space, material=None, roughness=None, pigment=(0, 0, 0)):
    h, w = data.shape[:2]
    rgba = np.ones((h,w,4), dtype=np.float32)
    if data.ndim == 2:
        rgba[:,:,:3] = data[:,:,None]
    else:
        rgba[:,:,:3] = data
    if bpy.data.images.get(name):bpy.data.images.remove(bpy.data.images[name],do_unlink=True)
    image = bpy.data.images.new(name, width=w, height=h, alpha=False)
    image.colorspace_settings.name = color_space
    image.pixels.foreach_set(rgba.reshape(-1))
    image.filepath_raw = str(ROOT / (name + ".png"))
    image.file_format = "PNG"
    image.save()
    if material is not None:
        path = ROOT / (name + ".png")
        pixels = wood_chroma["read_png"](path)
        rough = wood_chroma["read_png"](ROOT / (roughness.name + ".png")) if roughness else None
        wood_chroma["write_png"](path, wood_chroma["transform_rgb8"](pixels, material, rough, pigment))
        image.reload()
    image.pack()
    image.filepath_raw = "//" + name + ".png"
    return image


def surface_material(name, color, roughness, normal):
    if bpy.data.materials.get(name):bpy.data.materials.remove(bpy.data.materials[name],do_unlink=True)
    mat, shader = material_nodes(name, "ShaderNodeBsdfPrincipled")
    shader.inputs["Metallic"].default_value = 0
    for image, socket in ((color,"Base Color"),(roughness,"Roughness")):
        node = mat.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        mat.node_tree.links.new(node.outputs["Color"], shader.inputs[socket])
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = normal
    bump = mat.node_tree.nodes.new("ShaderNodeNormalMap")
    mat.node_tree.links.new(tex.outputs["Color"], bump.inputs["Color"])
    mat.node_tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return mat


def piece_pair(scene, piece, profile, wood_material, atlas, fit):
    body = piece_body(scene, piece, profile, wood_material)
    body.name = piece["id"] + "_Surface"
    old = body.data
    top = max((f for f in old.polygons if f.normal.z > .99), key=lambda f:f.area)
    boundary = list(top.vertices)
    raw = [(tuple(v.co)) for v in old.vertices]
    faces = [tuple(f.vertices) for f in old.polygons if f.index != top.index]
    side_count = len(faces)
    aw, ah = atlas.size
    u0,v0,u1,v1 = piece["atlasUVBounds"]
    atlas_alpha = np.array(atlas.pixels[:],dtype=float).reshape(ah,aw,4)[:,:,3]
    alpha = atlas_alpha[round(v0*ah):round(v1*ah),round(u0*aw):round(u1*aw)]
    verts,edges,depths,evidence = surface.constraint_graph(alpha,fit)
    n = len(boundary)
    coords = [(raw[i][0],raw[i][1]) for i in boundary] + verts
    depths = [0]*n + depths
    edges = [(i,(i+1)%n) for i in range(n)] + [(a+n,b+n) for a,b in edges]
    out,_,triangles,orig,_,_ = delaunay_2d_cdt([V2(v) for v in coords],edges,[],0,1e-8,True)
    lookup = {tuple(round(c,7) for c in v):i for i,v in enumerate(raw)}
    mapped=[]
    for xy,ids in zip(out,orig):
        if not ids:
            # CDT may split constraint intersections at a native saddle. Resolve
            # depth from intersecting source edges, and reject crossing bands.
            hits=[]
            for a,b in edges:
                ax,ay=coords[a];bx,by=coords[b];dx,dy=bx-ax,by-ay
                t=((xy.x-ax)*dx+(xy.y-ay)*dy)/max(dx*dx+dy*dy,1e-30)
                if -.0001<=t<=1.0001 and math.hypot(xy.x-ax-t*dx,xy.y-ay-t*dy)<1e-7:
                    hits.append(depths[a]+t*(depths[b]-depths[a]))
            assert hits and max(hits)-min(hits)<1e-5, (piece['id'],'crossed depth bands',list(xy),hits)
            depth=sum(hits)/len(hits)
        else:
            depth = sum(depths[i] for i in ids)/len(ids)
        if any(i < n for i in ids):
            mapped.append(boundary[next(i for i in ids if i < n)])
            continue
        point=(xy.x,xy.y,top_z(profile,xy.y)-depth)
        key=tuple(round(c,7) for c in point)
        if key not in lookup:
            lookup[key]=len(raw);raw.append(point)
        mapped.append(lookup[key])
    for tri in triangles:
        assert len(tri)==3
        face=tuple(mapped[i] for i in tri)
        a,b,c=[raw[i] for i in face]
        if (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<0:face=tuple(reversed(face))
        faces.append(face)
    assert len(raw)<=surface.SPEC["maxVerticesPerPiece"], (piece["id"],len(raw))
    assert len(triangles)<surface.SPEC["maxTrianglesPerPiece"], (piece["id"],len(raw),len(triangles))
    mesh=bpy.data.meshes.new(body.name)
    mesh.from_pydata(raw,[],faces);mesh.update()
    body.data=mesh
    bpy.data.meshes.remove(old)
    mesh.materials.append(wood_material)
    mesh.materials.append(wood_material)
    mesh.materials.append(wood_material)
    uv=mesh.uv_layers.new(name="UVMap")
    for face in mesh.polygons:
        face.material_index=1 if face.index>=side_count else 0
        face.use_smooth = face.index>=side_count
        for li in face.loop_indices:
            x,y,z=mesh.vertices[mesh.loops[li].vertex_index].co
            if face.index<side_count and abs(face.normal.y)>.7:
                face.material_index=2
                uv.data[li].uv=(x/profile['width']+.5,z/profile['baseThickness'])
            elif face.index<side_count and abs(face.normal.x)>.4:
                uv.data[li].uv=(z/profile['baseThickness'],y/profile['length']+.5)
            else:uv.data[li].uv=(x/profile['width']+.5,y/profile['length']+.5)
    groups={};accum={}
    for face in mesh.polygons:
        ds=[top_z(profile,mesh.vertices[i].co.y)-mesh.vertices[i].co.z for i in face.vertices]
        if face.index<side_count:group=('exterior',face.index)
        elif max(ds)-min(ds)<1e-6:group=('plane',round(sum(ds)/len(ds),5))
        else:group=('wall',round(min(ds),5),round(max(ds),5))
        groups[face.index]=group
        for i in face.vertices:
            key=(i,group)
            accum[key]=accum.get(key,Vector((0,0,0)))+face.normal*face.area
    normals=[]
    for face in mesh.polygons:
        for li in face.loop_indices:
            normal=accum[(mesh.loops[li].vertex_index,groups[face.index])].normalized()
            normals.append(tuple(normal))
    mesh.normals_split_custom_set(normals)
    root = bpy.data.objects.new(piece["id"], None)
    scene.collection.objects.link(root)
    root["piece_id"],root["glyph"] = piece["id"],piece["glyph"]
    root["source_photo"],root["source_crop_pixels"] = piece["sourcePhoto"],piece["crop"]
    root["surface_evidence"] = json.dumps(dict(evidence,vertices=len(raw),topTriangles=len(triangles)))
    root["placement"] = "Bottom origin; Blender tip +Y; glTF tip -Z; board placement height .025"
    body.parent=root
    return root,body


def bake_pair(pair,piece,profile,atlas,fit,pigment,wood_material,end_material):
    aw,ah=atlas.size;u0,v0,u1,v1=piece['atlasUVBounds']
    alpha=np.array(atlas.pixels[:],dtype=float).reshape(ah,aw,4)[round(v0*ah):round(v1*ah),round(u0*aw):round(u1*aw),3]
    color,rough,normal,material_evidence=surface.bake_maps(piece,profile,fit,alpha,pigment)
    rough_image=generated_image('Surface_'+piece['id']+'_Roughness',rough,'Non-Color')
    maps=[generated_image('Surface_'+piece['id']+'_Color',color,'sRGB','Carved_'+piece['id'],rough_image,pigment),
          rough_image,generated_image('Surface_'+piece['id']+'_Normal',normal,'Non-Color')]
    mat=surface_material('Carved_'+piece['id'],*maps)
    mesh=pair[1].data
    mesh.materials[0]=wood_material;mesh.materials[1]=mat;mesh.materials[2]=end_material
    pair[0]['surface_evidence']=json.dumps(dict(json.loads(pair[0]['surface_evidence']),**material_evidence))


def preflight(pairs,profiles,pieces):
    import collections
    from mathutils.bvhtree import BVHTree
    reports=[]
    for piece in pieces:
        root,body=pairs[piece['id']];mesh=body.data
        edges=collections.Counter();directed=collections.Counter()
        for face in mesh.polygons:
            assert face.area>1e-14,(piece['id'],'degenerate',face.index)
            for a,b in zip(face.vertices,list(face.vertices[1:])+[face.vertices[0]]):
                edges[tuple(sorted((a,b)))]+=1;directed[a,b]+=1
        assert all(v==2 for v in edges.values()),(piece['id'],'edge incidence',collections.Counter(edges.values()))
        assert all(directed[b,a]==c for (a,b),c in directed.items()),(piece['id'],'winding')
        assert len(mesh.vertices)-len(edges)+len(mesh.polygons)==2
        evidence=json.loads(root['surface_evidence']);profile=profiles[piece['shapeProfile']]
        bvh=BVHTree.FromPolygons([v.co for v in mesh.vertices],[tuple(f.vertices) for f in mesh.polygons])
        for kind,probes in [('floor',evidence['floorProbes']),('counter',evidence['counterProbes'])]:
            for x,y in probes:
                hit=bvh.ray_cast(Vector((x,y,1)),Vector((0,0,-1)))[0]
                assert hit is not None
                depth=top_z(profile,y)-hit.z
                assert (depth>.0077 if kind=='floor' else abs(depth)<1e-6),(piece['id'],kind,depth)
        for probe in evidence['componentProbes']:
            x,y=probe['point'];hit=bvh.ray_cast(Vector((x,y,1)),Vector((0,0,-1)))[0]
            assert hit is not None and top_z(profile,y)-hit.z>probe['expectedDepth']*.5,(piece['id'],'uncut native component',probe)
        assert evidence['contourMaxDeviationPx']<=surface.SPEC['contourTolerancePx']
        reports.append(dict(id=piece['id'],**evidence,watertight=True,winding=True,euler=2))
    (ROOT/'surface-geometry.json').write_text(json.dumps(dict(ok=True,pieces=reports),indent=2)+'\n',encoding='utf-8',newline='\n')
    return reports


def bake_materials(pieces,pairs,profiles,fits,atlas,promoted_ids,srgb):
    dummy_fit=dict(fits["Pawn"],planeBounds=[100,100,101,101])
    wood_color,wood_rough,wood_normal,_=surface.bake_maps(pieces[0],profiles[pieces[0]["shapeProfile"]],dummy_fit,np.zeros((2,2)),[0,0,0])
    wood_maps=[generated_image("Surface_Wood"+suffix,data,space,"Honey_Wood" if suffix=="_Color" else None) for suffix,data,space in
               (("_Color",wood_color,"sRGB"),("_Roughness",wood_rough,"Non-Color"),("_Normal",wood_normal,"Non-Color"))]
    wood_material=surface_material("Honey_Wood",*wood_maps)
    end_color=np.empty_like(wood_color);end_color[:]=[.855,.719,.468]
    q=(np.arange(surface.SPEC["textureSize"])+.5)/surface.SPEC["textureSize"]
    ex,ez=np.meshgrid(q-.5,q*.23)
    rings=np.sin(np.sqrt((ex+.7)**2+(ez+.35)**2)*900)*.012
    end_color+=rings[:,:,None]*np.array([1,.8,.6])
    end_maps=[generated_image("Surface_Endgrain"+suffix,data,space,"Honey_Endgrain" if suffix=="_Color" else None) for suffix,data,space in
              (("_Color",end_color,"sRGB"),("_Roughness",wood_rough,"Non-Color"),("_Normal",np.dstack([np.full_like(ex,.5),np.full_like(ex,.5),np.ones_like(ex)]),"Non-Color"))]
    end_material=surface_material("Honey_Endgrain",*end_maps)
    for piece in pieces:
        bake_pair(pairs[piece['id']],piece,profiles[piece['shapeProfile']],atlas,fits[piece['id']],srgb if piece['id'] in promoted_ids else [0,0,0],wood_material,end_material)


def render_macro(source,pairs):
    macro=bpy.data.scenes.new("Ichiji_Macro")
    clone_pair(macro,pairs["Bishop"],"Macro_Bishop",(-.49,0,0))
    clone_pair(macro,pairs["Horse"],"Macro_Horse",(.49,0,0))
    camera_at(macro,"Macro_Camera",(0,0,.12),5,math.radians(38),1.95)
    render_settings(macro,1600,1100,ROOT / "carved-macro.png", rig_scale=.32)
    bpy.context.window.scene=macro
    bpy.ops.render.render(write_still=True)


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
        if old_scene.name.startswith(("Ichiji_", "Surface_Seam_Probe")):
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
    provenance = json.loads((ROOT / "references/manifest.json").read_text(encoding="utf-8"))
    atlas = bpy.data.images.load(str(ROOT / "glyph-atlas.png"), check_existing=False)
    atlas.name = "Ichiji_Glyph_Atlas"
    atlas.alpha_mode = "STRAIGHT"
    atlas.pack()
    atlas.use_fake_user = True
    alpha = list(atlas.pixels)[3::4]
    fits = {p["id"]: lettering.fit_lettering(p, profiles[p["shapeProfile"]], tuple(atlas.size), alpha) for p in pieces}
    (ROOT / "lettering-evidence.json").write_text(json.dumps(fits, indent=2) + "\n", encoding="utf-8", newline="\n")
    scene = bpy.data.scenes.new("Ichiji_Export")
    bpy.context.window.scene = scene
    sample = source.objects["Piece_Blockout_Black_00"]
    pairs={p['id']:piece_pair(scene,p,profiles[p['shapeProfile']],sample.data.materials[0],atlas,fits[p['id']]) for p in pieces}
    geometry=preflight(pairs,profiles,pieces)
    if geometry_only:return dict(ok=True,phase="all15 geometry preflight",geometry=geometry)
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
    render_settings(closeup, 1800, 1350, ROOT / "all-pieces.png", rig_scale=1.25)
    bpy.context.window.scene = closeup
    bpy.ops.render.render(write_still=True)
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
    render_settings(game, 1600, 900, ROOT / "game-camera.png")
    bpy.context.window.scene = game
    bpy.ops.render.render(write_still=True)
    render_macro(source,pairs)
    apply_preview_lighting(source)
    manifest = {"set": "ichiji", "source": provenance["page"], "license": provenance["license"],
                "coordinates": {"cellWidth": 1, "up": "+Y", "tip": "-Z", "origin": "bottom", "placementHeight": .025},
                "atlas": {"embeddedInGlb": False, "role": "immutable source mask; generated composite maps embedded", "sourceFile": "assets-src/blender/pieces/ichiji/glyph-atlas.png"}, "shapeProfiles": profiles, "surfaceSpec": surface.SPEC, "surfaceEvidence": {id: json.loads(pair[0]["surface_evidence"]) for id,pair in pairs.items()}, "inkPalette": palette, "inkRoles": {p["id"]: "promoted" if p["id"] in promoted_ids else "normal" for p in pieces}, "letteringFits": fits, "pieces": pieces}
    (EXPORT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    for filename in ("generate.py", "surface.py", "lettering.py", "pieces.json", "shape-profiles.json", "ink-palette.json", "README.md", "surface-design.md", "verify_blender.py"):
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
