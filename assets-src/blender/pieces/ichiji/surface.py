import math

import numpy as np

SPEC = {"woodRoughness": .46, "textureSize": 1024}


def pixel_centers():
    size = SPEC["textureSize"]
    return (np.arange(size) + .5) / size


def wood_maps(profile):
    uv = pixel_centers()
    x, y = np.meshgrid((uv - .5) * profile["width"], (uv - .5) * profile["length"])
    warp = .7 * np.sin(x * 13 + y * 2.4) + .27 * np.sin(x * 34 + y * 5) + .11 * np.sin(x * 90 + y * 13)
    phase = x * 95 + warp
    fibers = np.sin(phase * math.tau)
    secondary = np.sin((x * 157 + warp * .71 + np.sin(y * 11 + x * 27) * .16) * math.tau)
    intensity = .55 + .25 * np.sin(x * 19 + y * 1.6) + .2 * np.sin(x * 53 - y * 4)
    fine = np.maximum(0, secondary) ** 18
    drift = np.sin(x * 25 + y * .8) * .006 + np.sin(x * 41 - y * 2.1) * .003
    variation = fibers * .012 * intensity + secondary * .005 - fine * .012 + drift
    wood = np.stack([.855 + variation, .719 + variation * .85, .468 + variation * .65], axis=-1)

    nx = .006 * np.cos(phase * math.tau)
    ny = .002 * np.sin(y * 67)
    normal = np.stack([nx * .5 + .5, ny * .5 + .5, np.sqrt(1 - nx * nx - ny * ny) * .5 + .5], axis=-1)
    return wood, normal


def sample_alpha(alpha, x, y):
    height, width = alpha.shape
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    tx, ty = x - ix, y - iy

    def get(dx, dy):
        xx, yy = ix + dx, iy + dy
        inside = (xx >= 0) & (xx < width) & (yy >= 0) & (yy < height)
        return np.where(inside, alpha[np.clip(yy, 0, height - 1), np.clip(xx, 0, width - 1)], 0)

    return (get(0, 0) * (1 - tx) + get(1, 0) * tx) * (1 - ty) + (get(0, 1) * (1 - tx) + get(1, 1) * tx) * ty


def paint_glyph(wood, profile, fit, alpha, pigment):
    uv = pixel_centers() - .5
    x0, y0, _, _ = fit["planeBounds"]
    scale = fit["unitsPerPixel"]
    px = (uv * profile["width"] - x0) / scale - .5
    py = (uv * profile["length"] - y0) / scale - .5
    mask = sample_alpha(alpha, px[None, :], py[:, None])[..., None]
    return wood * (1 - mask) + np.asarray(pigment) * mask
