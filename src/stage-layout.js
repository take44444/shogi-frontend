export function fitStage(surface, shell) {
  const scale = Math.min(shell.clientWidth / 1600, shell.clientHeight / 900);
  const origin = shell.getBoundingClientRect();
  const dpr = window.devicePixelRatio;
  surface.style.setProperty('--stage-scale', scale);
  surface.style.left = `${Math.round((origin.left + (shell.clientWidth - 1600 * scale) / 2) * dpr) / dpr - origin.left}px`;
  surface.style.top = `${Math.round((origin.top + (shell.clientHeight - 900 * scale) / 2) * dpr) / dpr - origin.top}px`;
}
