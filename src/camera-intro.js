import * as THREE from 'three';

export function createCameraIntro(camera, initialPose, finalPose, onUpdate, onChange = () => {}) {
  const timeline = { status: 'paused', progress: 0, duration: 4500 };
  const finalFocus = new THREE.Vector3(0, 0, -finalPose.position.length())
    .applyQuaternion(finalPose.quaternion)
    .add(finalPose.position);
  const focus = new THREE.Vector3();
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
      camera.position.lerpVectors(initialPose.position, finalPose.position, eased);
      camera.lookAt(focus.lerpVectors(initialPose.focus, finalFocus, eased));
      camera.fov = THREE.MathUtils.lerp(initialPose.fov, finalPose.fov, eased);
      camera.zoom = finalPose.zoom;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    onUpdate(t);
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
  return { play, seek, skip, snapshot };
}
