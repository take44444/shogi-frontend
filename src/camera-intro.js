import * as THREE from 'three';

export function createCameraIntro(camera, { scale, groundY, stepFrontZ, stepTopY, boardFocus }, finalPose, onUpdate, onChange = () => {}) {
  const timeline = { status: 'paused', progress: 0, duration: 5000 };
  const { lerp, smoothstep } = THREE.MathUtils;
  const centerX = finalPose.position.x;
  const openingY = lerp(groundY, stepTopY, 0.5);
  const openingZ = stepFrontZ + 7.15 * scale;
  const nearStepsZ = stepFrontZ + 0.65 * scale;
  const apexY = groundY + 3 * scale;
  const approachEnd = 0.42;
  const riseEnd = 0.72;
  const stepFocus = new THREE.Vector3(centerX, openingY, stepFrontZ);
  const finalAim = new THREE.Vector3(0, 0, -finalPose.position.distanceTo(boardFocus))
    .applyQuaternion(finalPose.quaternion)
    .add(finalPose.position);
  const focus = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const viewDirection = new THREE.Vector3();
  let frame = null;
  let lastTime = null;
  let resumeWhenVisible = false;

  function snapshot() { return { ...timeline }; }
  function apply() {
    const t = timeline.progress;
    focus.lerpVectors(stepFocus, boardFocus, smoothstep(t, approachEnd, 0.65));
    if (t === 1) {
      camera.position.copy(finalPose.position);
      camera.quaternion.copy(finalPose.quaternion);
    } else {
      aim.copy(focus);
      if (t < approachEnd) {
        const approach = smoothstep(t, 0, approachEnd);
        camera.position.set(centerX, openingY, lerp(openingZ, nearStepsZ, approach));
      } else if (t < riseEnd) {
        const rise = smoothstep(t, approachEnd, riseEnd);
        camera.position.set(centerX, lerp(openingY, apexY, rise), nearStepsZ);
      } else {
        const descent = smoothstep(t, riseEnd, 1);
        camera.position.set(
          centerX,
          lerp(apexY, finalPose.position.y, descent),
          lerp(nearStepsZ, finalPose.position.z, descent),
        );
        aim.lerp(finalAim, descent);
      }
      camera.lookAt(aim);
    }
    camera.fov = finalPose.fov;
    camera.zoom = finalPose.zoom;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const focusDistance = focus.sub(camera.position).dot(camera.getWorldDirection(viewDirection));
    onUpdate(t, focusDistance);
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
