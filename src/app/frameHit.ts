import { createContact, type Contact } from '../sim/collision/collision';

interface Spot { x: number; z: number; yaw: number }

/**
 * 이번 프레임에서 불꽃을 낼 접점: 가장 센 충돌, 없으면 닿은 채 가장 빨리 긁는 것.
 * 물리는 틱의 자리에서 부딪히고 화면의 차는 틱과 틱 사이에 그려진다(친구 방에서 되감아 알게 된 충돌은 0.3초 전 자리일 수도 있다).
 * 접점을 그대로 쓰면 닿은 곳보다 앞이나 뒤에서 튄다 → 부딪힌 때의 내 차에서 본 자리로 적어 두었다가 그린 차에 붙인다.
 */
export class FrameHit {
  private readonly best = createContact();
  private readonly drawn = createContact();
  private yaw = 0;

  clear(): void {
    this.best.impulse = this.best.slide = 0;
  }

  /** me = 부딪힌 틱의 내 차. */
  pick(c: Contact, me: Spot): void {
    const { best } = this;
    if (!(c.impulse > best.impulse || (best.impulse === 0 && c.slide > best.slide))) return;
    Object.assign(best, c);
    best.x -= me.x;
    best.z -= me.z;
    this.yaw = me.yaw;
  }

  /** 화면에 그린 내 차에 붙인 접점. 없으면 null. */
  on(me: Spot): Contact | null {
    const { best, drawn } = this;
    if (best.impulse <= 0 && best.slide <= 0) return null;
    const turn = me.yaw - this.yaw, s = Math.sin(turn), c = Math.cos(turn);
    drawn.impulse = best.impulse;
    drawn.slide = best.slide;
    drawn.x = me.x + best.x * c + best.z * s;
    drawn.z = me.z - best.x * s + best.z * c;
    drawn.nx = best.nx * c + best.nz * s;
    drawn.nz = -best.nx * s + best.nz * c;
    return drawn;
  }
}
