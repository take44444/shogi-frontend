import * as THREE from 'three';

export function createCameraIntro(camera, finalPose, onUpdate, onChange = () => {}) {
  const timeline = { status: 'paused', progress: 0, duration: 4500 };
  const initial = new THREE.PerspectiveCamera(47);
  initial.position.set(8, 24, 38);
  initial.lookAt(8, 15, -35);
  let frame = null;
  let lastTime = null;
  let resumeWhenVisible = false;

  function snapshot() { return { ...timeline }; }
  function apply() {
    const t = timeline.progress;
    const eased = t * t * (3 - 2 * t);
    if (t === 1) {
      camera.position.copy(finalPose.position);
      camera.quaternion.copy(finalPose.quaternion);
      camera.fov = finalPose.fov;
      camera.zoom = finalPose.zoom;
    } else {
      camera.position.lerpVectors(initial.position, finalPose.position, eased);
      camera.quaternion.slerpQuaternions(initial.quaternion, finalPose.quaternion, eased);
      camera.fov = THREE.MathUtils.lerp(initial.fov, finalPose.fov, eased);
      camera.zoom = finalPose.zoom;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    onUpdate();
    onChange(snapshot());
  }
  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    lastTime = null;
  }
  function tick(now) {
    frame = null;
    if (lastTime !== null) timeline.progress = Math.min(1, timeline.progress + (now - lastTime) / timeline.duration);
    lastTime = now;
    if (timeline.progress === 1) {
      timeline.status = 'complete';
      lastTime = null;
    }
    apply();
    if (timeline.status === 'playing') frame = requestAnimationFrame(tick);
  }
  function play() {
    stop();
    if (timeline.progress === 1) timeline.progress = 0;
    resumeWhenVisible = document.hidden;
    timeline.status = document.hidden ? 'paused' : 'playing';
    apply();
    if (timeline.status === 'playing') frame = requestAnimationFrame(tick);
  }
  function pause() {
    stop();
    resumeWhenVisible = false;
    if (timeline.status !== 'complete') timeline.status = 'paused';
    onChange(snapshot());
  }
  function seek(progress) {
    if (!Number.isFinite(progress)) throw new TypeError('導入の進行度には数値が必要です');
    stop();
    resumeWhenVisible = false;
    timeline.progress = THREE.MathUtils.clamp(progress, 0, 1);
    timeline.status = 'paused';
    apply();
  }
  function skip() {
    stop();
    resumeWhenVisible = false;
    timeline.progress = 1;
    timeline.status = 'complete';
    apply();
  }
  function visibilityChanged() {
    if (document.hidden && timeline.status === 'playing') {
      pause();
      resumeWhenVisible = true;
    } else if (!document.hidden && resumeWhenVisible) play();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  apply();
  return { play, pause, seek, skip, snapshot, dispose() { stop(); document.removeEventListener('visibilitychange', visibilityChanged); } };
}
