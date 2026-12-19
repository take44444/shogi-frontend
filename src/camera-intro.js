import * as THREE from 'three';

export function createCameraIntro(camera, { scale, groundY, stepFrontZ, stepTopY, approachBackZ, ceilingY, boardFocus }, finalPose, onUpdate, onChange = () => {}) {
  const apexTime = 4745;
  const descentDuration = 1000;
  const apexProgress = 0.73;
  const timeline = { status: 'paused', progress: 0, duration: apexTime + descentDuration };
  const { lerp, smoothstep } = THREE.MathUtils;
  const centerX = boardFocus.x;
  const openingY = lerp(groundY, stepTopY, 0.5);
  const openingZ = approachBackZ - 1.4 * scale;
  const riseStart = new THREE.Vector3(centerX, openingY, stepFrontZ + 1.75 * scale);
  const apex = new THREE.Vector3(centerX, ceilingY - 0.4 * scale, boardFocus.z);
  const rise = new THREE.CubicBezierCurve3(
    riseStart,
    new THREE.Vector3(centerX, openingY, riseStart.z - 1.25 * scale),
    new THREE.Vector3(centerX, apex.y - 0.75 * scale, apex.z + 0.65 * scale),
    apex,
  );
  const approachLength = openingZ - riseStart.z;
  const riseLength = rise.getLength();
  const stepFocus = new THREE.Vector3(centerX, openingY, stepFrontZ);
  const finalAim = new THREE.Vector3(0, 0, -finalPose.position.distanceTo(boardFocus))
    .applyQuaternion(finalPose.quaternion)
    .add(finalPose.position);
  const focus = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const viewDirection = new THREE.Vector3();
  let frame = null;
  let lastTime = null;
  let video;
  let playback;
  let stallTimer;
  let resumeWhenVisible = false;

  function snapshot() {
    const progress = video ? Math.min(1, video.currentTime * 1000 / timeline.duration) : timeline.progress;
    return { ...timeline, progress, ascent: Math.min(1, progress * timeline.duration / apexTime) };
  }
  function setPose(progress) {
    const elapsed = progress * timeline.duration;
    const t = elapsed <= apexTime
      ? lerp(0, apexProgress, elapsed / apexTime)
      : lerp(apexProgress, 1, (elapsed - apexTime) / descentDuration);
    focus.lerpVectors(stepFocus, boardFocus, smoothstep(t, 0.38, 0.52));
    if (t === 1) {
      camera.position.copy(finalPose.position);
      camera.quaternion.copy(finalPose.quaternion);
    } else {
      aim.copy(focus);
      if (t < apexProgress) {
        const distance = smoothstep(t, 0, apexProgress) * (approachLength + riseLength);
        if (distance < approachLength) {
          camera.position.set(centerX, openingY, openingZ - distance);
        } else {
          rise.getPointAt(Math.min(1, (distance - approachLength) / riseLength), camera.position);
        }
      } else {
        const descent = smoothstep(t, apexProgress, 1);
        camera.position.lerpVectors(apex, finalPose.position, descent);
        aim.lerp(finalAim, descent);
      }
      const pitch = Math.atan2(aim.y - camera.position.y, camera.position.z - aim.z);
      camera.rotation.set(pitch, 0, 0);
    }
    camera.fov = finalPose.fov;
    camera.zoom = finalPose.zoom;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const focusDistance = focus.sub(camera.position).dot(camera.getWorldDirection(viewDirection));
    onUpdate(t, focusDistance);
  }
  function apply() {
    setPose(timeline.progress);
    onChange(snapshot());
  }
  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    lastTime = null;
    if (video) {
      clearInterval(stallTimer);
      playback = undefined;
      video.onerror = video.onended = null;
      video.pause();
    }
  }
  function releaseVideo() {
    if (!video) return;
    video.hidden = true;
    video.removeAttribute('src');
    video.load();
    video = undefined;
  }
  function fallback() {
    timeline.progress = snapshot().progress;
    stop();
    releaseVideo();
    play();
  }
  function trackAscent() {
    const state = snapshot();
    frame = state.ascent < 1 ? requestAnimationFrame(trackAscent) : null;
    onChange(state);
  }
  function playVideo() {
    frame = null;
    video.hidden = false;
    video.onerror = fallback;
    video.onended = skip;
    let previousTime = video.currentTime;
    stallTimer = setInterval(() => {
      if (video.currentTime === previousTime) return fallback();
      previousTime = video.currentTime;
    }, 1000);
    const attempt = video.play();
    playback = attempt;
    attempt.then(() => {
      if (playback !== attempt) return;
      timeline.status = 'playing';
      trackAscent();
    }, () => {
      if (playback === attempt) fallback();
    });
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
  function play(introVideo = video) {
    if (playback || frame !== null) return;
    video = introVideo;
    resumeWhenVisible = document.hidden;
    if (document.hidden) return;
    if (video?.ended) return skip();
    if (video) {
      timeline.status = 'loading';
      frame = requestAnimationFrame(playVideo);
      return;
    }
    timeline.status = 'playing';
    apply();
    frame = requestAnimationFrame(tick);
  }
  function seek(progress) {
    if (!Number.isFinite(progress)) throw new TypeError('導入の進行度には数値が必要です');
    stop();
    releaseVideo();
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
    if (video) {
      releaseVideo();
      onChange(snapshot());
    } else apply();
  }
  function visibilityChanged() {
    if (document.hidden && (timeline.status === 'playing' || timeline.status === 'loading')) {
      stop();
      resumeWhenVisible = true;
      timeline.status = 'paused';
      onChange(snapshot());
    } else if (!document.hidden && resumeWhenVisible) play();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  setPose(1);
  return {
    play,
    skip,
    isComplete: () => timeline.status === 'complete',
    ...(__MATCH_VERIFICATION__ && { seek, snapshot }),
  };
}
