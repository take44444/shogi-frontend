"""Aspect-preserving physical ink fit. Layout values are fractions of wood width/length.

Atlas coordinates and alpha samples use a bottom-left origin. Nonzero alpha counts,
including antialias fringe; clearance measures whole pixel squares, not just centers.
"""
import math


def fit_lettering(piece, profile, atlas_size, alpha):
    aw, ah = atlas_size
    u0, v0, u1, v1 = piece["atlasUVBounds"]
    pixels = [(x, y) for y in range(round(v0 * ah), round(v1 * ah))
              for x in range(round(u0 * aw), round(u1 * aw)) if alpha[y * aw + x] > 0]
    if not pixels:
        raise ValueError(piece["id"] + ": no nontransparent ink")
    bounds = [min(x for x, y in pixels), min(y for x, y in pixels),
              max(x for x, y in pixels) + 1, max(y for x, y in pixels) + 1]
    layout = piece["inkLayout"]
    iw, ih = bounds[2] - bounds[0], bounds[3] - bounds[1]
    scale = min(profile["width"] * layout["maxWidth"] / iw,
                profile["length"] * layout["maxHeight"] / ih)
    cx, cy = (bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2
    center_y = profile["length"] * layout["centerY"]
    plane = [(u0 * aw - cx) * scale, (v0 * ah - cy) * scale + center_y,
             (u1 * aw - cx) * scale, (v1 * ah - cy) * scale + center_y]
    w, h = profile["width"], profile["length"]
    sx, sy = w * profile["shoulderWidthRatio"] / 2, h * (profile["shoulderPosition"] - .5)
    outline = [(-w/2, -h/2), (w/2, -h/2), (sx, sy), (0, h/2), (-sx, sy)]
    clearances = []
    for a, b in zip(outline, outline[1:] + outline[:1]):
        dx, dy = b[0]-a[0], b[1]-a[1]
        clearance = min((dx*((y-cy)*scale+center_y-a[1])-dy*((x-cx)*scale-a[0]))
                        for x, y in pixels) / math.hypot(dx, dy)
        clearance += min(0, dx * scale) / math.hypot(dx, dy)
        clearance += min(0, -dy * scale) / math.hypot(dx, dy)
        clearances.append(clearance)
    assert min(clearances) > profile["bevel"] * 2, (piece["id"], clearances)
    return {"planeBounds": plane, "alphaPixelBounds": bounds, "unitsPerPixel": scale,
            "inkWidth": iw*scale, "inkHeight": ih*scale, "centerY": center_y,
            "widthFraction": iw*scale/w, "heightFraction": ih*scale/h,
            "edgeClearances": clearances, "minimumClearance": min(clearances),
            "bevelSafetyInset": profile["bevel"]*2, "nontransparentPixels": len(pixels)}
