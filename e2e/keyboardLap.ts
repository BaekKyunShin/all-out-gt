import { keyboardDriver } from '../src/sim/ai/keyboardDriver';
import { soloStart, startSoloRun, type SoloKey } from '../src/sim/race/soloStart';
import { emptyInput, type DriverInput } from '../src/sim/vehicle/types';

/**
 * 키보드 한 바퀴의 그림자 판(E2E 「실제 키 입력 한 바퀴」 — e2e/accountRecords.spec.ts). 게임과 같은 칸으로 SoloRun을 Node에서 짓고(soloStart —
 * 게임·검증 서버와 같은 시작 상태), 게임이 돈 틱 수만큼 같은 조작으로 따라 돌며(follow), 키보드 시험 운전자(keyboardDriver — 고정본을 만든 운전자)가
 * 다음 프레임 동안 누를 키를 정한다(next). 시뮬레이션은 결정론이라 게임 틱 수와 그동안 누른 키만 맞으면 그림자 판의 차가 곧 게임의 차다.
 * 게임은 키를 프레임 처음에 한 번 읽어(Keyboard.readDriver) 그 프레임의 틱(1~2틱)에 같이 쓰므로, 운전자도 프레임마다 한 번만 정한다.
 * 그래서 운전자가 「틱」으로 세는 유지 시간(STEER_HOLD · HB_HOLD · HB_REST)은 사실상 프레임(약 2틱)으로 센다 — 기준은 그림자 판이라 게임과
 * 맞고 틀림에는 영향이 없고, 이 판의 랩이 고정본(틱마다 정한 운전) 랩과 다른 까닭이다.
 *
 * Vite runnerImport로만 불러온다: src/data가 JSON을 가져오는 줄(import 속성 없음)을 Playwright의 ESM 로더가 읽지 못한다.
 */

/** 운전 → 누를 키(Playwright 키 이름 — 게임 조작키 src/input/keyboard.ts DEFAULT_BINDINGS). */
export function keysOf(input: DriverInput): string[] {
  const keys: string[] = [];
  if (input.throttle > 0) keys.push('ArrowUp');
  if (input.brake > 0) keys.push('ArrowDown');
  if (input.steer < 0) keys.push('ArrowLeft');
  if (input.steer > 0) keys.push('ArrowRight');
  if (input.handbrake) keys.push('Space');
  if (input.nitro) keys.push('Shift');
  return keys;
}

export interface ShadowLap {
  /** 그림자 판이 돈 틱 수. */
  readonly ticks: number;
  /** 결승 기록(ms) — 결승선을 지나기 전이면 undefined. */
  readonly lapMs: number | undefined;
  /** 게임이 지난 프레임에 ticks까지 돌았다: 그동안 누른 키(지난 next)로 따라 돈다(결승선을 지나면 멈춘다). */
  follow(ticks: number): void;
  /** 다음 프레임 동안 누를 키(지금 그림자 차로 운전자가 정한다). */
  next(): string[];
}

export function shadowLap(key: SoloKey): ShadowLap {
  const start = soloStart(key);
  const run = startSoloRun(start);
  const drive = keyboardDriver(start.env.track, run.vehicle, start.env.gripScale);
  const want = emptyInput();
  /** 지난 next가 정한(게임이 지금 누르고 있는) 조작. */
  const held = emptyInput();
  return {
    get ticks() {
      return run.ticks;
    },
    get lapMs() {
      return run.lapMs;
    },
    follow(ticks) {
      if (ticks < run.ticks) throw new Error(`게임 틱(${ticks})이 그림자 판(${run.ticks})보다 적다 — 틱을 잘못 읽었거나 판이 어긋났다`);
      while (run.ticks < ticks && run.lapMs === undefined) run.tick(held);
    },
    next() {
      drive(run.ticks, want);
      Object.assign(held, want);
      return keysOf(held);
    },
  };
}
