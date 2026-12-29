import type { DriverInput } from '../sim/vehicle/types';
import type { Vehicle } from '../sim/vehicle/vehicle';

/** 달리는 사람에게 지금 알려 줄 것: 거꾸로 달리고 있다 · 막혀서 못 나온다. */
export type Lost = 'wrong' | 'stuck';

/** 가려는데 이만큼(초) 제자리면 막힌 것이다. 출발이나 벽을 긁고 다시 나갈 때는 여기까지 오지 않는다. */
const STUCK_S = 2.5;
/** 이보다 느리면(m/s — 시속 5km) 제자리다. */
const STILL = 1.4;

/** 막혔거나 거꾸로 달리는지 지켜본다(경주 중 프레임마다 update). 벗어나면 그 프레임에 거둔다. */
export class LostWatch {
  /** 제자리에서 나가려고 키를 누른 시간(초). */
  private tried = 0;
  /** 이 판에서 아직 한 번도 ↑를 누르지 않았다(다른 키로 몰려는 사람). */
  idle = true;

  reset(): void {
    this.tried = 0;
    this.idle = true;
  }

  /** wrongWay = 진행이 본 역주행(RaceProgress — 뒤로 1.5초면 켜지고, 앞으로 0.5초를 달려야 꺼진다). */
  update(dt: number, v: Pick<Vehicle, 'vx' | 'vz' | 'speed' | 'yaw' | 'q'>, input: DriverInput, wrongWay: boolean): Lost | undefined {
    if (input.throttle > 0.5) this.idle = false;
    if (Math.hypot(v.vx, v.vz) > STILL) this.tried = 0;
    // 막힌 사람은 ↑나 ↓ 하나를 누르고 있다. 둘을 함께 밟거나 Space를 누른 채면 스스로 서 있는 것이다.
    else if (input.throttle > 0.5 !== input.brake > 0.5 && !input.handbrake) this.tried += dt;
    // 돌아섰거나 R로 복귀했으면 다시 0.5초를 달리기 전이라도 거꾸로가 아니다.
    const ahead = Math.sin(v.yaw) * v.q.tx + Math.cos(v.yaw) * v.q.tz;
    if (wrongWay && (ahead < 0 || v.speed < -1)) return 'wrong';
    return this.tried > STUCK_S ? 'stuck' : undefined;
  }
}
