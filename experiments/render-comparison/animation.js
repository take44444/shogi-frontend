const ease = value => value * value * (3 - 2 * value);
const phase = (time, start, end) => ease(Math.min(1, Math.max(0, (time - start) / (end - start))));

export const CLIPS = {
  promotion: {
    label: '成りの動き', duration: 5,
    sample(time) {
      return {
        x: 0.8 * phase(time, 0.7, 3.7), z: -1.1 * phase(time, 0.7, 3.7),
        lift: 0.95 * phase(time, 0, 1) * (1 - phase(time, 3.7, 5)),
        flip: Math.PI * phase(time, 1.2, 3.5), yaw: 0,
      };
    },
  },
  capture: {
    label: '取る動き', duration: 5,
    sample(time) {
      return {
        x: 0, z: -1.1 * phase(time, 0.7, 2),
        lift: 0.45 * phase(time, 0.7, 1) * (1 - phase(time, 1.4, 2)),
        flip: 0, yaw: 0,
        captured: {
          x: 3 * phase(time, 0.9, 3.8), z: 0,
          lift: 1.15 * phase(time, 0, 0.7) * (1 - phase(time, 3.8, 5)),
          flip: 0, yaw: Math.PI * (1 - phase(time, 0.9, 3.8)),
        },
      };
    },
  },
};

export function finiteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}
