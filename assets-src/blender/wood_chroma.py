import struct
import zlib

import numpy as np

FACTORS = {'Shogi_Warm_Wood': 1.42, 'Shogi_Dark_Wood': 1.36,
           'Terrace_Polished_Rosewood': 1.32, 'Honey_Wood': 1.24,
           'Honey_Endgrain': 1.24}


def decode(value):
    return np.where(value <= .04045, value / 12.92, ((value + .055) / 1.055) ** 2.4)


def increase_chroma(value, factor):
    r, g, b = np.moveaxis(value, -1, 0)
    l = np.cbrt(.4122214708*r + .5363325363*g + .0514459929*b)
    m = np.cbrt(.2119034982*r + .6806995451*g + .1073969566*b)
    s = np.cbrt(.0883024619*r + .2817188376*g + .6299787005*b)
    L = .2104542553*l + .793617785*m - .0040720468*s
    a = 1.9779984951*l - 2.428592205*m + .4505937099*s
    b = .0259040371*l + .7827717662*m - .808675766*s

    def rgb(scale):
        l = (L + .3963377774*a*scale + .2158037573*b*scale) ** 3
        m = (L - .1055613458*a*scale - .0638541728*b*scale) ** 3
        s = (L - .0894841775*a*scale - 1.291485548*b*scale) ** 3
        return np.stack((4.0767416621*l - 3.3077115913*m + .2309699292*s,
                         -1.2684380046*l + 2.6097574011*m - .3413193965*s,
                         -.0041960863*l - .7034186147*m + 1.707614701*s), axis=-1)

    result = rgb(factor)
    limited = np.any((result < 0) | (result > 1), axis=-1)
    lo = np.ones(L.shape)
    hi = np.full(L.shape, factor)
    for _ in range(9):
        mid = (lo + hi) / 2
        test = rgb(mid)
        valid = np.all((test >= 0) & (test <= 1), axis=-1)
        lo = np.where(valid, mid, lo)
        hi = np.where(valid, hi, mid)
    return np.clip(np.where(limited[..., None], rgb(lo), result), 0, 1)


def transform_rgb8(pixels, material, roughness=None, pigment=(0, 0, 0)):
    factor = 1.24 if material.startswith('Carved_') else FACTORS.get(material)
    if factor is None:
        return pixels.copy()
    source = np.asarray(pixels, dtype=np.uint8)
    alpha = np.zeros(source.shape[:-1]) if roughness is None else np.clip(
        (round(.46*255) - roughness[..., 1].astype(float)) / (round(.46*255) - round(.18*255)), 0, 1)
    pigment = np.floor(np.asarray(pigment)*255 + .5)
    protected = alpha >= .98
    denominator = np.where(protected, 1, 1-alpha)
    wood = np.clip((source/255 - alpha[..., None]*pigment/255) / denominator[..., None], 0, 1)
    linear = increase_chroma(decode(wood), factor)
    encoded = np.where(linear <= .0031308, 12.92*linear, 1.055*linear**(1/2.4)-.055)
    encoded = np.floor(encoded*255 + .5)
    mixed = np.floor(encoded*(1-alpha[..., None]) + pigment*alpha[..., None] + .5).astype(np.uint8)
    return np.where(protected[..., None], source, mixed)


def read_png(path):
    data = path.read_bytes()
    offset = 8
    compressed = []
    while offset < len(data):
        size = struct.unpack_from('!I', data, offset)[0]
        kind = data[offset+4:offset+8]
        payload = data[offset+8:offset+8+size]
        if kind == b'IHDR':
            width, height, depth, color, _, _, interlace = struct.unpack('!2I5B', payload)
            assert depth == 8 and color in (2, 6) and interlace == 0
        elif kind == b'IDAT':
            compressed.append(payload)
        offset += size + 12
    channels = 3 if color == 2 else 4
    raw = np.frombuffer(zlib.decompress(b''.join(compressed)), dtype=np.uint8).reshape(height, width*channels+1)
    result = np.zeros((height, width*channels), dtype=np.uint8)
    for y, row in enumerate(raw):
        filter_type = row[0]
        if filter_type == 0:
            result[y] = row[1:]
        elif filter_type == 2:
            result[y] = row[1:] + (result[y-1] if y else 0)
        else:
            for x, value in enumerate(row[1:]):
                a = int(result[y, x-channels]) if x >= channels else 0
                b = int(result[y-1, x]) if y else 0
                c = int(result[y-1, x-channels]) if y and x >= channels else 0
                p = a+b-c
                distances = (abs(p-a), abs(p-b), abs(p-c))
                predictor = a if filter_type == 1 else (a+b)//2 if filter_type == 3 else (a, b, c)[distances.index(min(distances))]
                result[y, x] = (int(value)+predictor) % 256
    return result.reshape(height, width, channels)[..., :3]


def write_png(path, pixels):
    height, width, _ = pixels.shape
    def chunk(kind, data):
        return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind+data))
    raw = b''.join(b'\0'+row.tobytes() for row in pixels)
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0))
                     + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
