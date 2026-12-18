#version 300 es
precision highp float;

in vec2 uv;
uniform vec2 phase;
uniform vec2 boost;
uniform float rowHeight;
out vec4 color;

float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y) - .5;
}

float motes(vec2 p, float t) {
  float lane = p.x * 15.0 / (1.0 + max(0.0, p.y) * .32);
  float id = floor(lane);
  float seed = hash(vec2(id, 3.0));
  float age = fract(t * (.38 + .38 * seed) + hash(vec2(id, 4.0)));
  float altitude = age * (.28 + .78 * seed);
  vec2 d = vec2((fract(lane) - .5 - .21 * sin(t * 2.0 + id)) * 22.0,
                (p.y - altitude) * 100.0);
  float r = dot(d, d) / (.5 + seed);
  return (exp(-r * .68) + .18 * exp(-r * .06)) * sin(age * 3.14159);
}

void main() {
  bool ranked = uv.y >= .5;
  float rowY = ranked ? uv.y - (1.0 - rowHeight) : uv.y;
  if (rowY < 0.0 || rowY >= rowHeight) {
    color = vec4(0.0);
    return;
  }

  float energy = ranked ? boost.x : boost.y;
  float t = (ranked ? phase.x : phase.y) * .64 + 18.0;
  float x = uv.x * 2.0 - 1.02;
  float y = (rowY / rowHeight - .24) * 1.72;
  float lift = smoothstep(.18, .86, x);
  float height = .68 + .24 * lift;
  float h = y / height - lift * lift * .07;
  float edge = 1.0 - smoothstep(.61, .94, abs(x));
  float fade = smoothstep(-.41, -.16, y) * (1.0 - smoothstep(.87, 1.22, y))
    * (1.0 - smoothstep(.92, 1.0, abs(uv.x * 2.0 - 1.0)));

  float outward = sqrt(x * x + .035);
  vec2 flow = vec2(outward * 4.8 - h * 1.9 - t * .83, h * 2.8 - t * .62 + 2.0 * x);
  float swell = noise(flow);
  float fold = noise(flow * 2.13 + vec2(swell, -swell) * 1.38);
  float ripple = noise(flow * 5.7 + fold * 2.0);
  float turbulence = swell + .48 * fold + .14 * ripple;
  float plume = h - (.20 + .28 * h) * turbulence * .62;
  float halo = exp(-abs(plume) * 4.3);
  float mist = exp(-abs(plume - .12) * 5.0) * smoothstep(-.3, .45, turbulence);
  float silk = exp(-28.0 * abs(plume - .075)) + .58 * exp(-43.0 * abs(plume - .17 - .11 * fold));
  float grain = .62 + .74 * noise(flow * 1.48 + 8.0) + .21 * ripple;
  float sparks = motes(vec2(x, h), t);
  vec3 glow = ranked ? vec3(1.0, .21, .035) : vec3(.055, .42, 1.0);
  vec3 flame = ranked ? vec3(1.0, .59, .12) : vec3(.14, .88, 1.0);
  vec3 pearl = ranked ? vec3(1.0, .88, .54) : vec3(.65, .98, 1.0);
  vec3 light = glow * (.52 * halo + .52 * mist) + flame * (.42 * mist + .54 * silk)
    + pearl * (.58 * silk * silk + 1.4 * sparks);
  light *= edge * fade * grain * .82 * (1.0 + .45 * energy);
  color = vec4(light, max(light.r, max(light.g, light.b)));
}
