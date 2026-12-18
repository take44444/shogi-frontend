import fragmentSource from './matchmaking-aura.glsl?raw';

const vertexSource = `#version 300 es
out vec2 uv;

void main() {
  uv = vec2((gl_VertexID == 1) ? 2.0 : 0.0, (gl_VertexID == 2) ? 2.0 : 0.0);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

function createProgram(gl) {
  const program = gl.createProgram();
  if (!program) return null;
  const shaders = [];
  let linked = false;

  try {
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertexSource],
      [gl.FRAGMENT_SHADER, fragmentSource],
    ]) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    linked = gl.getProgramParameter(program, gl.LINK_STATUS);
    return linked ? program : null;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
    if (!linked) gl.deleteProgram(program);
  }
}

export function mountMatchmakingAura(actions, signal) {
  if (signal.aborted) return;
  const rows = Array.from(actions.querySelectorAll('.matchmaking-button'), button => ({
    button, phase: 0, boost: 0,
  }));
  if (rows.length !== 2) return;
  const [ranked, casual] = rows;

  const canvas = document.createElement('canvas');
  canvas.className = 'matchmaking-aura';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = actions.clientWidth;
  canvas.height = actions.clientHeight;

  let gl;
  let program;
  let phase;
  let boost;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) return;
    program = createProgram(gl);
    if (!program) return;
    phase = gl.getUniformLocation(program, 'phase');
    boost = gl.getUniformLocation(program, 'boost');
    gl.useProgram(program);
    gl.uniform1f(gl.getUniformLocation(program, 'rowHeight'), ranked.button.clientHeight / canvas.height);
    gl.viewport(0, 0, canvas.width, canvas.height);
  } catch {
    if (program) gl.deleteProgram(program);
    return;
  }

  const listeners = new AbortController();
  const listen = { signal: listeners.signal };
  let hovered;
  let previous;
  let frame;

  for (const { button } of rows) {
    button.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'touch') hovered = button;
    }, listen);
    button.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'touch' && hovered === button) hovered = undefined;
    }, listen);
  }
  actions.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') hovered = undefined;
  }, { ...listen, capture: true });

  function animate(now) {
    const delta = Math.min(.05, (now - (previous ?? now)) / 1000);
    previous = now;
    for (const row of rows) {
      const focused = row === ranked && row.button.matches(':focus-visible');
      const active = hovered === row.button || focused;
      const blend = 1 - Math.exp(-delta / (active ? .15 : .24));
      row.boost += (Number(active) - row.boost) * blend;
      row.phase += delta * (1 + .3 * row.boost);
    }

    gl.uniform2f(phase, ranked.phase, casual.phase);
    gl.uniform2f(boost, ranked.boost, casual.boost);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frame = requestAnimationFrame(animate);
  }

  function syncVisibility() {
    cancelAnimationFrame(frame);
    previous = undefined;
    if (!document.hidden) frame = requestAnimationFrame(animate);
  }

  function dispose() {
    listeners.abort();
    signal.removeEventListener('abort', dispose);
    cancelAnimationFrame(frame);
    canvas.remove();
    gl.deleteProgram(program);
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  canvas.addEventListener('webglcontextlost', dispose, listen);
  document.addEventListener('visibilitychange', syncVisibility, listen);
  signal.addEventListener('abort', dispose, { once: true });
  actions.prepend(canvas);
  syncVisibility();
}
