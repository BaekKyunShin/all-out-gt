import type { ChaseConfig } from '../render/camera/chase';
import type { SteeringConfig } from '../input/steeringFilter';
import type { VehicleParams } from '../sim/vehicle/types';
import { DRIFT_EXIT, DRIFT_HOLD } from '../sim/vehicle/vehicle';

/** 개발용 실시간 튜닝 패널(F4). lil-gui는 개발 빌드에서만 불러온다. */
export async function openTuningPanel(target: { params: () => VehicleParams; steering: SteeringConfig; chase: ChaseConfig }): Promise<() => void> {
  const { default: GUI } = await import('lil-gui');
  const gui = new GUI({ title: 'Tuning (F4)' });
  const car = gui.addFolder('Car (현재 차량)');
  const p = target.params();
  car.add(p, 'muLat', 0.6, 2.2, 0.01);
  car.add(p, 'rearGrip', 0.8, 1.2, 0.01);
  car.add(p.tire, 'B', 10, 40, 0.5).name('tire sharpness');
  car.add(p, 'rollFront', 0.3, 0.8, 0.01);
  car.add(p, 'peakTorque', 100, 2500, 10);
  car.add(p, 'maxSteer', 0.3, 0.8, 0.01);
  const st = gui.addFolder('Steering (키보드)');
  st.add(target.steering, 'rateIn', 1, 10, 0.1);
  st.add(target.steering, 'rateInFast', 0.5, 8, 0.1);
  st.add(target.steering, 'rateOut', 1, 14, 0.1);
  st.add(target.steering, 'minLockFraction', 0.05, 0.6, 0.01);
  st.add(target.steering, 'lockSpeed', 10, 60, 1);
  st.add(target.steering, 'easeInPower', 1, 3, 0.05).name('easeInPower (고속 점진)');
  const cam = gui.addFolder('Camera');
  cam.add(target.chase, 'distance', 3, 14, 0.1);
  cam.add(target.chase, 'height', 0.8, 5, 0.05);
  cam.add(target.chase, 'fovBase', 40, 80, 1);
  cam.add(target.chase, 'fovMax', 50, 100, 1);
  cam.add(target.chase, 'velocityBlend', 0, 1, 0.01);
  cam.add(target.chase, 'lateralShift', 0, 1.5, 0.01);
  cam.add(target.chase, 'driftVelocityBlend', 0, 1.2, 0.01);
  cam.add(target.chase, 'driftSide', 0, 6, 0.1);
  cam.add(target.chase, 'driftPull', 0, 2, 0.05);
  const drift = gui.addFolder('Drift (누르는 동안)');
  drift.add(DRIFT_HOLD, 'angle', 0.2, 0.8, 0.01).name('hold angle (rad)');
  drift.add(DRIFT_HOLD, 'kp', 0, 30, 0.5).name('hold kp');
  drift.add(DRIFT_HOLD, 'kd', 0, 8, 0.1).name('hold kd');
  drift.add(DRIFT_HOLD, 'carve', 0, 1.2, 0.01).name('carve (grip share)');
  drift.add(DRIFT_HOLD, 'brake', 0, 1, 0.05).name('carve cut (brake)');
  drift.add(DRIFT_HOLD, 'drive', 0, 1, 0.01).name('drive share');
  drift.add(DRIFT_HOLD, 'traction', 0, 1, 0.01).name('rear traction');
  drift.add(DRIFT_HOLD, 'resist', 0, 1, 0.01).name('resist (load)');
  drift.add(DRIFT_HOLD, 'scrub', 0, 0.2, 0.005).name('scrub (side grip)');
  drift.add(DRIFT_EXIT, 'time', 0.1, 1, 0.01).name('exit time (s)');
  drift.add(DRIFT_EXIT, 'kp', 0, 60, 1).name('exit kp');
  drift.add(DRIFT_EXIT, 'kd', 0, 20, 0.5).name('exit kd');
  return () => gui.destroy();
}
