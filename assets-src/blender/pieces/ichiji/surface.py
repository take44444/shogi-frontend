"""Deterministic native-mask contour and portable material baking helpers.

Coordinates are pixel centers (bottom-up like Blender images). Blender alone
adapts this planar constraint graph to its native constrained triangulator.
"""
import heapq
import math
import numpy as np

SPEC = dict(depth=.008, distanceLevelsPx=[0,.25,1.5,3], levelDepths=[0,.0018,.005,.008],
            contourTolerancePx=.12, maxVerticesPerPiece=24000, maxTrianglesPerPiece=40000,
            woodRoughness=.46, lacquerRoughness=.18, textureSize=1024, seed=173)


def native_field(alpha):
    a=np.pad(np.asarray(alpha,dtype=float),1)
    inside=a>=.5
    d=np.full(a.shape,np.inf)
    d[~inside]=a[~inside]-.5
    heap=[]
    h,w=a.shape
    for y,x in zip(*np.nonzero(inside)):
        if not all(inside[y+dy,x+dx] for dx,dy in ((1,0),(-1,0),(0,1),(0,-1))):
            d[y,x]=a[y,x]-.5
            heapq.heappush(heap,(d[y,x],y,x))
    while heap:
        value,y,x=heapq.heappop(heap)
        if value!=d[y,x]: continue
        for dx,dy,cost in ((1,0,1),(-1,0,1),(0,1,1),(0,-1,1),(1,1,2**.5),(-1,1,2**.5),(1,-1,2**.5),(-1,-1,2**.5)):
            ny,nx=y+dy,x+dx
            if inside[ny,nx] and value+cost<d[ny,nx]:
                d[ny,nx]=value+cost
                heapq.heappush(heap,(value+cost,ny,nx))
    return d


def contours(field, level):
    """Native center-split marching cells; shared edges weld all contour loops."""
    h,w=field.shape
    points={}; segments=[]
    for y in range(h-1):
        for x in range(w-1):
            values=[field[y,x],field[y,x+1],field[y+1,x+1],field[y+1,x]]
            coords=[(x,y),(x+1,y),(x+1,y+1),(x,y+1)]
            if min(values)>level or max(values)<=level:continue
            center=(x+.5,y+.5)
            center_value=sum(values)/4
            for corner in range(4):
                tri=[coords[corner],coords[(corner+1)%4],center]
                vv=[values[corner],values[(corner+1)%4],center_value]
                hits=[]
                for i,j in ((0,1),(1,2),(2,0)):
                    if (vv[i]>level)==(vv[j]>level):continue
                    key=tuple(sorted((tri[i],tri[j])))
                    t=(level-vv[i])/(vv[j]-vv[i])
                    points[key]=(tri[i][0]+t*(tri[j][0]-tri[i][0])-.5,
                                 tri[i][1]+t*(tri[j][1]-tri[i][1])-.5)
                    hits.append(key)
                if len(hits)==2:segments.append(tuple(hits))
    adjacent={}
    for a,b in segments:
        adjacent.setdefault(a,[]).append(b);adjacent.setdefault(b,[]).append(a)
    assert all(len(v)==2 for v in adjacent.values()), 'Open contour'
    remaining=set(adjacent);loops=[];measured=0.0
    while remaining:
        start=min(remaining);prev=None;now=start;loop=[]
        while True:
            remaining.discard(now);loop.append(points[now])
            nxt=next(v for v in adjacent[now] if v!=prev)
            prev,now=now,nxt
            if now==start:break
        original=loop
        def simplify(chain):
            nonlocal measured
            a=chain[0];b=chain[-1];dx=b[0]-a[0];dy=b[1]-a[1];length=dx*dx+dy*dy
            distances=[]
            for q in chain[1:-1]:
                t=max(0,min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/max(length,1e-20)))
                distances.append(math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy))
            if distances and max(distances)>.07:
                i=distances.index(max(distances))+1
                return simplify(chain[:i+1])[:-1]+simplify(chain[i:])
            measured=max(measured,max(distances,default=0))
            return [a,b]
        split=max(range(1,len(loop)),key=lambda i:(loop[i][0]-loop[0][0])**2+(loop[i][1]-loop[0][1])**2)
        loop=simplify(original[:split+1])[:-1]+simplify(original[split:]+original[:1])[:-1]
        if len(loop)<3:loop=original
        loops.append(loop)
    return loops,measured


def depth_at(distance):
    return float(np.interp(distance,SPEC['distanceLevelsPx'],SPEC['levelDepths']))


def component_probes(field,fit):
    """One deepest native sample per 4-connected cut component, even tiny cuts."""
    remaining=set(zip(*np.nonzero(field>0)))
    probes=[]
    while remaining:
        first=remaining.pop();pending=[first];deepest=first
        while pending:
            y,x=pending.pop()
            if field[y,x]>field[deepest]:deepest=(y,x)
            for q in ((y-1,x),(y+1,x),(y,x-1),(y,x+1)):
                if q in remaining:remaining.remove(q);pending.append(q)
        y,x=deepest;scale=fit['unitsPerPixel'];x0,y0,_,_=fit['planeBounds']
        probes.append(dict(point=[x0+(x-.5)*scale,y0+(y-.5)*scale],expectedDepth=depth_at(field[y,x])))
    return probes


def constraint_graph(alpha,fit):
    field=native_field(alpha)
    vertices=[];edges=[];depths=[];counts=[];deviations=[]
    scale=fit['unitsPerPixel'];x0,y0,_,_=fit['planeBounds']
    for level,depth in zip(SPEC['distanceLevelsPx'],SPEC['levelDepths']):
        loops,deviation=contours(field,level);counts.append(len(loops));deviations.append(deviation)
        for loop in loops:
            start=len(vertices)
            vertices.extend((x0+x*scale,y0+y*scale) for x,y in loop)
            depths.extend([depth]*len(loop))
            edges.extend((start+i,start+(i+1)%len(loop)) for i in range(len(loop)))
    for y in range(1,field.shape[0]-1):
        for x in range(1,field.shape[1]-1):
            v=field[y,x]
            if 0<v<3 and v>=np.max(field[y-1:y+2,x-1:x+2]):
                vertices.append((x0+(x-.5)*scale,y0+(y-.5)*scale));depths.append(depth_at(v))
    inside=np.asarray(alpha)>=.5
    remaining={(x,y) for y in range(inside.shape[0]) for x in range(inside.shape[1]) if not inside[y,x]}
    counters=[]
    while remaining:
        first=remaining.pop();pending=[first];component=[first];border=False
        while pending:
            x,y=pending.pop();border |= x in (0,inside.shape[1]-1) or y in (0,inside.shape[0]-1)
            for q in ((x-1,y),(x+1,y),(x,y-1),(x,y+1)):
                if q in remaining:remaining.remove(q);pending.append(q);component.append(q)
        if not border:
            cx=sum(q[0] for q in component)/len(component);cy=sum(q[1] for q in component)/len(component)
            counters.append(min(component,key=lambda q:(q[0]-cx)**2+(q[1]-cy)**2))
    def world(q):return [x0+(q[0]+.5)*scale,y0+(q[1]+.5)*scale]
    ys,xs=np.nonzero(field[1:-1,1:-1]>=3)
    floors=[world((int(xs[i]),int(ys[i]))) for i in np.linspace(0,len(xs)-1,min(12,len(xs)),dtype=int)]
    return vertices,edges,depths,dict(componentProbes=component_probes(field,fit),contourLoops=counts,contourMaxDeviationPx=max(deviations),nativeSize=list(np.asarray(alpha).shape),constraintVertices=len(vertices),floorProbes=floors,counterProbes=[world(q) for q in counters])


def sample_alpha(alpha,x,y):
    a=np.asarray(alpha);h,w=a.shape
    x=np.asarray(x);y=np.asarray(y)
    xi=np.floor(x).astype(int);yi=np.floor(y).astype(int);tx=x-xi;ty=y-yi
    def get(dx,dy):
        xx=xi+dx;yy=yi+dy
        return np.where((xx>=0)&(xx<w)&(yy>=0)&(yy<h),a[np.clip(yy,0,h-1),np.clip(xx,0,w-1)],0)
    return (get(0,0)*(1-tx)+get(1,0)*tx)*(1-ty)+(get(0,1)*(1-tx)+get(1,1)*tx)*ty


def bake_maps(piece,profile,fit,alpha,pigment):
    """Opaque surface map; authored alpha is sampled without modifying source."""
    n=SPEC['textureSize'];uv=(np.arange(n)+.5)/n
    x,y=np.meshgrid((uv-.5)*profile['width'],(uv-.5)*profile['length'])
    warp=.7*np.sin(x*13+y*2.4)+.27*np.sin(x*34+y*5)+.11*np.sin(x*90+y*13)
    phase=x*95+warp
    fibers=np.sin(phase*math.tau)
    secondary=np.sin((x*157+warp*.71+np.sin(y*11+x*27)*.16)*math.tau)
    intensity=.55+.25*np.sin(x*19+y*1.6)+.2*np.sin(x*53-y*4)
    fine=np.maximum(0,secondary)**18
    drift=np.sin(x*25+y*.8)*.006+np.sin(x*41-y*2.1)*.003
    variation=fibers*.012*intensity+secondary*.005-fine*.012+drift
    wood=np.stack([.855+variation,.719+variation*.85,.468+variation*.65],axis=-1)
    px=(x-fit['planeBounds'][0])/fit['unitsPerPixel']-.5
    py=(y-fit['planeBounds'][1])/fit['unitsPerPixel']-.5
    mask=sample_alpha(alpha,px,py)
    color=wood*(1-mask[...,None])+np.array(pigment)*mask[...,None]
    rough=SPEC['woodRoughness']*(1-mask)+SPEC['lacquerRoughness']*mask
    nx=.006*np.cos(phase*math.tau)*(1-mask);ny=.002*np.sin(y*67)*(1-mask)
    normal=np.stack([nx*.5+.5,ny*.5+.5,np.sqrt(1-nx*nx-ny*ny)*.5+.5],axis=-1)
    return color,rough,normal,dict(grainAxis='+Y',textureSize=n,woodRoughness=SPEC['woodRoughness'],lacquerRoughness=SPEC['lacquerRoughness'],pigmentSrgb=list(pigment),nativeAlphaUnmodified=True)
