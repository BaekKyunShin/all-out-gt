import { describe, expect, it } from 'vitest';
import { DEG, angleDelta } from '../core/math';
import { CARS } from '../data/cars';
import { TRACKS } from '../data/tracks';
import { newPose, type CarPose } from '../render/camera/cinematic';
import { focusCoc } from '../render/core/focusMath';
import { gridSlots } from '../sim/race/session';
import { buildTrack } from '../sim/track/track';
import {
  MENU_SHOTS,
  MenuStage,
  STAGE,
  STAGE_SCREENS,
  Settled,
  boardEdge,
  shotFor,
  inCameraZone,
  isStageScreen,
  newStagePose,
  stageFor,
  stageRivalsAfter,
  stageShowsRivals,
  openSide,
  screenBox,
  skyline,
  solveShot,
  stageCar,
  stageDepth,
  stageEase,
  stageEye,
  stageFocus,
  stageToWorld,
  type ScreenRect,
  type StageCar,
  type StagePose,
  type StageRoom,
  type StageScreen,
} from './menuStage';

const ASPECTS = [16 / 9, 21 / 9, 4 / 3];
/** 도심 서킷 출발 그리드: 플레이어는 오른쪽 줄(가운데에서 −3m), 벽은 양쪽 16.3m → 왼쪽이 열려 있다. */
const ROOM: StageRoom = openSide(-3, 16.3, 16.3);
const SMALL = stageCar(CARS.find((c) => c.id === 'mazda-rx7')!);
const WIDE = stageCar(CARS.find((c) => c.id === 'bugatti-chiron-super-sport')!);
const TALL = stageCar(CARS.find((c) => c.id === 'porsche-taycan-turbo-gt')!);
const EPS = 2e-3;

/** UI가 놓여 차가 들어가면 안 되는 곳을 뺀 영역: 왼쪽 40% 밖(왼쪽 단 본문은 33%에서 끝난다), 차고는 아래 22% 위, 화면 가장자리 안쪽. */
function safeArea(screen: StageScreen): ScreenRect {
  return { x0: STAGE.uiLeft, x1: 1 - STAGE.edge, y0: STAGE.edge, y1: screen === 'garage' ? 1 - STAGE.garageStrip : 1 - STAGE.edge };
}

function inside(inner: ScreenRect, outer: ScreenRect, eps = EPS): boolean {
  return inner.x0 >= outer.x0 - eps && inner.x1 <= outer.x1 + eps && inner.y0 >= outer.y0 - eps && inner.y1 <= outer.y1 + eps;
}

/** 글만 읽는 화면: 왼쪽 단 뒤가 조용해야 한다(노면뿐). */
const QUIET = ['records', 'settings', 'credits'] as const;

/**
 * 차 상자 가운데 기준 점 (앞 ahead, 왼쪽 left, 노면 위 up)의 화면 위치(왼쪽 위 0,0)와 카메라 축 거리.
 * 월드 변환(stageToWorld)한 카메라로 three.js lookAt과 같은 기준으로 투영한다.
 */
function project(pose: StagePose, car: StageCar, aspect: number, ahead: number, left: number, up: number): { x: number; y: number; depth: number } {
  // 차 원점을 월드 원점에, 앞 = +z, 왼쪽 = +x로 둔다(yaw 0).
  const cam = stageToWorld(pose, car, { x: 0, y: 0, z: 0, yaw: 0 }, newPose());
  const f = norm({ x: cam.look.x - cam.position.x, y: cam.look.y - cam.position.y, z: cam.look.z - cam.position.z });
  const r = norm({ x: -f.z, y: 0, z: f.x });
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const tan = Math.tan((cam.fov * DEG) / 2);
  const p = { x: left - cam.position.x, y: up - cam.position.y, z: car.centerAhead + ahead - cam.position.z };
  const depth = p.x * f.x + p.y * f.y + p.z * f.z;
  return { x: 0.5 + (0.5 * (p.x * r.x + p.y * r.y + p.z * r.z)) / depth / (tan * aspect), y: 0.5 - (0.5 * (p.x * u.x + p.y * u.y + p.z * u.z)) / depth / tan, depth };
}

function solve(screen: StageScreen, car: StageCar, aspect = 16 / 9, time = 0, room = ROOM): StagePose {
  return solveShot(MENU_SHOTS[screen], car, aspect, room, time, newStagePose());
}

/** 카메라에서 차 상자(여유 포함)까지 거리: 상자 안이면 0. */
function distanceToBox(pose: StagePose, car: StageCar): number {
  const e = stageEye(pose);
  const da = Math.max(0, Math.abs(e.ahead) - (car.length / 2 + STAGE.pad.ahead));
  const dl = Math.max(0, Math.abs(e.left) - (car.width / 2 + STAGE.pad.side));
  const du = Math.max(0, e.up - (car.height + STAGE.pad.up));
  return Math.hypot(da, dl, du);
}

function eyeDistance(a: StagePose, b: StagePose): number {
  const p = stageEye(a);
  const q = stageEye(b);
  return Math.hypot(p.ahead - q.ahead, p.left - q.left, p.up - q.up);
}

function close(a: StagePose, b: StagePose, eps = 1e-6): boolean {
  return (
    Math.abs(angleDelta(a.azimuth, b.azimuth)) < eps &&
    Math.abs(a.radius - b.radius) < eps &&
    Math.abs(a.height - b.height) < eps &&
    Math.abs(a.pan - b.pan) < eps &&
    Math.abs(a.tilt - b.tilt) < eps &&
    Math.abs(a.fov - b.fov) < eps &&
    Math.abs(a.blur - b.blur) < eps
  );
}

function stageOf(screen: StageScreen, car = TALL, aspect = 16 / 9): MenuStage {
  const s = new MenuStage(screen);
  s.setRoom(ROOM);
  s.setCar(car, true);
  s.update(0, aspect);
  return s;
}

describe('메뉴 배경 구도', () => {
  it('구도 영역은 UI가 놓이는 곳(왼쪽 40%, 차고는 아래 22%)과 화면 가장자리를 피한다(랭킹만 오른쪽 화면 밖으로 반쯤 — 아래 따로)', () => {
    for (const screen of STAGE_SCREENS) {
      const safe = safeArea(screen);
      expect(inside(MENU_SHOTS[screen].frame, safe, 0), screen).toBe(true);
    }
    // 왼쪽 단 본문(33%)과 차 사이에 숨 쉴 틈이 있고, 가림막은 화면 절반 남짓에서 풀린다.
    expect(STAGE.uiBody).toBeCloseTo(0.33, 2);
    expect(STAGE.uiLeft).toBeGreaterThanOrEqual(STAGE.uiBody + 0.06);
    expect(STAGE.uiScrim).toBeCloseTo(0.52, 2);
  });

  it('모든 화면 × 차 12종 × 화면비 3종: 차 상자의 여덟 꼭짓점이 구도 영역 안에 들어온다', () => {
    for (const screen of STAGE_SCREENS)
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          const box = screenBox(solve(screen, car, aspect), car, aspect);
          expect(inside(box, MENU_SHOTS[screen].frame), `${screen} ${spec.id} ${aspect.toFixed(2)} ${JSON.stringify(box)}`).toBe(true);
        }
  });

  it('차종이 달라도 화면에서 차지하는 크기가 같다: 다가갔을 때 구도 영역의 가로나 세로를 꽉 채운다', () => {
    for (const screen of STAGE_SCREENS) {
      const shot = MENU_SHOTS[screen];
      const f = shot.frame;
      // 달리 인이 끝난 순간(가장 가까울 때)과 화면에 막 들어온 순간(가장 물러났을 때).
      const closest = (shot.period * STAGE.dollyRatio) / 2;
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          const fillAt = (time: number): number => {
            const box = screenBox(solve(screen, car, aspect, time), car, aspect);
            // 영역 가운데에 놓인다.
            expect((box.x0 + box.x1) / 2, `${screen} ${spec.id}`).toBeCloseTo((f.x0 + f.x1) / 2, 3);
            expect((box.y0 + box.y1) / 2, `${screen} ${spec.id}`).toBeCloseTo((f.y0 + f.y1) / 2, 3);
            return Math.max((box.x1 - box.x0) / (f.x1 - f.x0), (box.y1 - box.y0) / (f.y1 - f.y0));
          };
          expect(fillAt(closest), `${screen} ${spec.id}`).toBeCloseTo(1, 3);
          expect(fillAt(0), `${screen} ${spec.id}`).toBeCloseTo(1 - shot.dolly, 3);
        }
    }
  });

  it('카메라는 차 상자 밖 멀찍이, 지면 위 최소 높이 이상에 있다', () => {
    for (const screen of STAGE_SCREENS)
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          const pose = solve(screen, car, aspect);
          expect(distanceToBox(pose, car), `${screen} ${spec.id}`).toBeGreaterThan(4);
          expect(stageEye(pose).up, `${screen} ${spec.id}`).toBeGreaterThanOrEqual(STAGE.minHeight);
        }
  });

  it('타이틀: 긴 렌즈(26~32°)로 잡은 낮은 앞 3/4, 차는 화면 오른쪽 2/3 지점', () => {
    const shot = MENU_SHOTS.title;
    expect(shot.fov).toBeGreaterThanOrEqual(26);
    expect(shot.fov).toBeLessThanOrEqual(32);
    expect(shot.azimuth).toBeGreaterThan(20);
    expect(shot.azimuth).toBeLessThan(60);
    expect(shot.height).toBeLessThan(0.8);
    for (const car of [SMALL, WIDE, TALL]) {
      const box = screenBox(solve('title', car), car, 16 / 9);
      expect((box.x0 + box.x1) / 2).toBeGreaterThan(0.62);
      expect((box.x0 + box.x1) / 2).toBeLessThan(0.72);
    }
  });

  it('메인: 타이틀보다 옆쪽 3/4, 차는 오른쪽 가운데~위(오른쪽 아래 카드 자리를 비운다)', () => {
    expect(MENU_SHOTS.main.azimuth).toBeGreaterThan(MENU_SHOTS.title.azimuth + 8);
    expect(MENU_SHOTS.main.azimuth).toBeLessThan(90);
    expect(MENU_SHOTS.main.fov).toBeLessThanOrEqual(34);
    for (const car of [SMALL, WIDE, TALL])
      for (const aspect of ASPECTS) {
        const box = screenBox(solve('main', car, aspect), car, aspect);
        expect(box.y1).toBeLessThan(0.68);
        expect((box.x0 + box.x1) / 2).toBeGreaterThan(0.6);
      }
  });

  it('차고: 옆 3/4에서 차 전체가 아래 썸네일 띠 위에 들어온다', () => {
    expect(MENU_SHOTS.garage.azimuth).toBeGreaterThan(55);
    expect(MENU_SHOTS.garage.azimuth).toBeLessThan(100);
    expect(MENU_SHOTS.garage.fov).toBeLessThanOrEqual(34);
    for (const spec of CARS)
      for (const aspect of ASPECTS) {
        const car = stageCar(spec);
        const box = screenBox(solve('garage', car, aspect), car, aspect);
        expect(box.y1, spec.id).toBeLessThan(1 - STAGE.garageStrip);
        expect(box.x0, spec.id).toBeGreaterThan(STAGE.uiLeft);
      }
  });

  it('레이스 설정: 차 뒤 높은 곳의 넓은 숏 — 지평선이 화면 위 1/3보다 아래(하늘 1/3 이상), 차는 오른쪽 아래', () => {
    const shot = MENU_SHOTS.setup;
    expect(shot.azimuth).toBeGreaterThan(140);
    expect(shot.height).toBeGreaterThan(2.5);
    expect(shot.fov).toBeGreaterThan(MENU_SHOTS.title.fov);
    for (const car of [SMALL, WIDE, TALL])
      for (const aspect of ASPECTS) {
        const pose = solve('setup', car, aspect);
        expect(skyline(pose, car), `${aspect}`).toBeGreaterThan(0.36);
        const box = screenBox(pose, car, aspect);
        expect((box.x0 + box.x1) / 2).toBeGreaterThan(0.6);
        expect((box.y0 + box.y1) / 2).toBeGreaterThan(0.6);
      }
  });

  it('랭킹 판이 끝나는 곳(boardEdge — leaderboard.css의 .ol-lb): 판이 최소 폭 710px에서 멈춰 작은 창일수록 화면을 더 덮는다', () => {
    expect(boardEdge(1920, 1080)).toBeCloseTo(0.4875, 3);
    expect(boardEdge(2560, 1440)).toBeCloseTo(0.4875, 3);
    expect(boardEdge(1280, 720)).toBeCloseTo(0.611, 3);
    expect(boardEdge(1024, 768)).toBeCloseTo(0.764, 3);
    // 960×640보다 작은 창에서는 판도 창과 함께 준다(tokens.css --px): 덮는 비율이 더 커지지 않는다.
    expect(boardEdge(800, 600)).toBeCloseTo(boardEdge(960, 720), 5);
    expect(boardEdge(640, 480)).toBeCloseTo(boardEdge(960, 720), 5);
    expect(boardEdge(1024, 512)).toBeCloseTo(boardEdge(1280, 640), 5);
    // 1280×720부터 기록 화면 구도(차 54% 오른쪽)로는 차 앞이 판 밑에 든다.
    expect(boardEdge(1280, 720)).toBeGreaterThan(MENU_SHOTS.records.frame.x0);
  });

  it('랭킹: 넓은 창은 기록 화면과 같은 구도(확정 시안 — 판 오른쪽에 차가 온전히 크게), 판이 차 자리를 덮는 좁은 창만 차를 오른쪽으로 민다', () => {
    const base = MENU_SHOTS.leaderboard;
    expect(base).toEqual(MENU_SHOTS.records);
    for (const [w, h] of [
      [1920, 1080],
      [2560, 1440],
      [1600, 1200],
    ] as const)
      expect(shotFor('leaderboard', w, h), `${w}×${h}`).toEqual(base);
    // 다른 화면은 창 크기와 상관없다.
    for (const screen of STAGE_SCREENS) if (screen !== 'leaderboard') expect(shotFor(screen, 1024, 768), screen).toBe(MENU_SHOTS[screen]);
    // 답은 고쳐 쓰는 같은 객체라 복사해 둔다.
    const at1280 = { ...shotFor('leaderboard', 1280, 720).frame };
    const at1024 = { ...shotFor('leaderboard', 1024, 768).frame };
    expect(at1280.x0).toBeGreaterThan(base.frame.x0);
    expect(at1024.x0).toBeGreaterThan(at1280.x0);
    // 민 만큼 조금 작게(아주 좁은 창에서도 차가 반 넘게 화면 밖으로 나가지 않게), 위아래 자리는 그대로.
    expect(at1024.x1 - at1024.x0).toBeLessThan(at1280.x1 - at1280.x0);
    expect(at1280.x1 - at1280.x0).toBeLessThan(base.frame.x1 - base.frame.x0);
    expect([at1024.y0, at1024.y1]).toEqual([base.frame.y0, base.frame.y1]);
  });

  it('랭킹: 창 크기마다 차는 판이 끝나는 곳보다 오른쪽, 넓을수록 온전하다(1280×720 거의 다 · 1024×768도 3분의 2 넘게 화면 안)', () => {
    const views: [number, number, number][] = [
      // 폭 · 높이 · 화면 안에 있어야 하는 차 상자 비율
      [1920, 1080, 1],
      [2560, 1440, 1],
      [1440, 900, 1],
      [1366, 768, 0.97],
      [1280, 720, 0.95],
      [1280, 1024, 0.95],
      [1024, 768, 0.6],
    ];
    for (const [w, h, visible] of views) {
      const shot = shotFor('leaderboard', w, h);
      for (const spec of CARS)
        for (const time of [0, shot.period / 4, shot.period / 2, (shot.period * 3) / 4]) {
          const car = stageCar(spec);
          const box = screenBox(solveShot(shot, car, w / h, ROOM, time, newStagePose()), car, w / h);
          const at = `${w}×${h} ${spec.id} t=${time}`;
          expect(box.x0, at).toBeGreaterThan(boardEdge(w, h));
          expect(Math.min(1, (1 - box.x0) / (box.x1 - box.x0)), at).toBeGreaterThanOrEqual(visible);
        }
    }
  });

  it('랭킹: 실제 트랙의 출발 그리드(모든 칸 — 열린 쪽 17.5m 남짓)에서 창 크기마다 차 12종이 구도 영역에 든다', () => {
    for (const def of TRACKS) {
      const track = buildTrack(def.layout);
      for (const slot of gridSlots(8, def.startS, track.length)) {
        const i = ((Math.round(slot.s / track.spacing) % track.count) + track.count) % track.count;
        const room = openSide(slot.lateral, track.wallLeft[i]!, track.wallRight[i]!);
        for (const [w, h] of [
          [1920, 1080],
          [1280, 720],
          [1024, 768],
          [1024, 576],
        ] as const) {
          const shot = shotFor('leaderboard', w, h);
          for (const spec of CARS) {
            const car = stageCar(spec);
            const box = screenBox(solveShot(shot, car, w / h, room, 0, newStagePose()), car, w / h);
            expect(inside(box, shot.frame), `${def.id} ${w}×${h} ${spec.id}`).toBe(true);
          }
        }
      }
    }
  });

  it('창 크기를 바꾸면(setViewport) 랭킹 구도가 다음 프레임부터 따라간다 — 다른 화면은 그대로', () => {
    const s = stageOf('leaderboard', TALL);
    s.setViewport(1920, 1080);
    const wide = screenBox({ ...s.update(0, 16 / 9) }, TALL, 16 / 9);
    expect(wide.x0).toBeLessThan(boardEdge(1280, 720));
    s.setViewport(1280, 720);
    const narrow = screenBox({ ...s.update(0, 16 / 9) }, TALL, 16 / 9);
    expect(narrow.x0).toBeGreaterThan(boardEdge(1280, 720));
    expect(s.moving).toBe(false);
    const r = stageOf('records', TALL);
    r.setViewport(1920, 1080);
    const a = { ...r.update(0, 16 / 9) };
    r.setViewport(1024, 768);
    expect(eyeDistance(a, r.update(0, 16 / 9))).toBeLessThan(1e-9);
  });

  it('기록·설정: 높은 데서 내려다보는 서로 다른 숏(앞 3/4, 옆 3/4) — 지평선이 화면 위 밖이라 하늘·관중석이 들지 않는다', () => {
    expect(MENU_SHOTS.records.azimuth).toBeGreaterThan(20);
    expect(MENU_SHOTS.records.azimuth).toBeLessThan(50);
    expect(MENU_SHOTS.settings.azimuth).toBeGreaterThan(60);
    expect(MENU_SHOTS.settings.azimuth).toBeLessThan(90);
    expect(Math.abs(MENU_SHOTS.records.azimuth - MENU_SHOTS.settings.azimuth)).toBeGreaterThanOrEqual(25);
    expect(Math.abs(MENU_SHOTS.records.height - MENU_SHOTS.settings.height)).toBeGreaterThanOrEqual(0.8);
    for (const screen of QUIET) {
      expect(MENU_SHOTS[screen].height, screen).toBeGreaterThan(4.5);
      for (const car of [SMALL, WIDE, TALL]) for (const aspect of ASPECTS) expect(skyline(solve(screen, car, aspect), car), `${screen} ${aspect.toFixed(2)}`).toBeLessThan(0);
    }
  });

  it('기록·설정: 차는 가림막 밖(화면 폭 52% 오른쪽)에 놓인다 — 표의 차 썸네일·값 칸 옆에 장면 속 차가 겹쳐 서지 않는다', () => {
    for (const screen of QUIET) {
      expect(MENU_SHOTS[screen].frame.x0, screen).toBeGreaterThanOrEqual(STAGE.uiScrim);
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          expect(screenBox(solve(screen, car, aspect), car, aspect).x0, `${screen} ${spec.id}`).toBeGreaterThan(STAGE.uiScrim - EPS);
        }
    }
  });

  it('기록·설정: 왼쪽 단 뒤(가림막이 풀리는 52%까지)는 노면뿐이다 — 벽·간판·관중석은 화면 맨 위 띠(16%) 안에만 걸친다', () => {
    // 벽 밑동(노면과 만나는 선)보다 먼 것은 모두 화면에서 그 선 위에 놓인다(카메라가 노면을 내려다본다).
    // 도심 그리드: 차에서 오른쪽 벽까지 13.3m, 왼쪽 벽까지 19.3m.
    // 4:3처럼 좁은 화면은 차를 구도 영역에 넣으려고 카메라가 물러나 띠가 넓어진다(화면 위 1/4까지).
    for (const screen of QUIET)
      for (const car of [SMALL, WIDE, TALL])
        for (const aspect of ASPECTS)
          for (const time of [0, MENU_SHOTS[screen].period / 4, (MENU_SHOTS[screen].period * 3) / 4]) {
            const pose = solve(screen, car, aspect, time);
            let lowest = 0;
            for (const left of [-13.3, 19.3])
              for (let ahead = -120; ahead <= 120; ahead += 1) {
                const p = project(pose, car, aspect, ahead, left, 0);
                if (p.depth <= 0.5 || p.x < 0 || p.x > STAGE.uiScrim || p.y < 0 || p.y > 1) continue;
                lowest = Math.max(lowest, p.y);
              }
            expect(lowest, `${screen} ${aspect.toFixed(2)} t=${time}`).toBeLessThan(aspect < 1.5 ? 0.25 : 0.16);
          }
  });

  it('기록·설정: 그리드에 서 있는 상대 차(숨기지 않는 칸)가 화면에 들어오지 않는다', () => {
    // 플레이어(그리드 5번째 칸) 기준 나머지 일곱 칸: 같은 줄은 16m 간격, 옆줄(왼쪽 6m)은 8m 엇갈린다.
    const rivals: [number, number][] = [
      [32, 0],
      [24, 6],
      [16, 0],
      [8, 6],
      [-8, 6],
      [-16, 0],
      [-24, 6],
    ];
    const shown = rivals.filter(([along, lateral]) => !inCameraZone(ROOM, along, lateral));
    expect(shown.length).toBe(4);
    for (const screen of QUIET)
      for (const car of [SMALL, WIDE, TALL])
        for (const aspect of ASPECTS)
          for (const time of [0, MENU_SHOTS[screen].period / 4, (MENU_SHOTS[screen].period * 3) / 4]) {
            const pose = solve(screen, car, aspect, time);
            for (const [along, lateral] of shown)
              for (const a of [-2.6, 0, 2.6])
                for (const l of [-1.1, 1.1])
                  for (const up of [0, 1.5]) {
                    const p = project(pose, car, aspect, along + a, lateral + l, up);
                    const visible = p.depth > 0.5 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1;
                    expect(visible, `${screen} ${aspect.toFixed(2)} 상대 (${along}, ${lateral})`).toBe(false);
                  }
          }
  });

  it('숨쉬기: 몇 도 범위를 느리게 오가고(한 바퀴 돌지 않는다) 차는 구도 영역을 벗어나지 않는다', () => {
    for (const screen of STAGE_SCREENS) {
      const shot = MENU_SHOTS[screen];
      expect(shot.sway, screen).toBeGreaterThan(0);
      expect(shot.sway, screen).toBeLessThanOrEqual(5);
      expect(shot.period, screen).toBeGreaterThanOrEqual(16);
      expect(shot.dolly, screen).toBeGreaterThan(0);
      expect(shot.dolly, screen).toBeLessThanOrEqual(0.08);
      const base = solve(screen, TALL);
      let minAz = Infinity;
      let maxAz = -Infinity;
      let minR = Infinity;
      let maxR = -Infinity;
      let prev = base;
      const dt = 0.1;
      for (let t = dt; t <= 240; t += dt) {
        const pose = solve(screen, TALL, 16 / 9, t);
        const az = angleDelta(base.azimuth, pose.azimuth) / DEG;
        minAz = Math.min(minAz, az);
        maxAz = Math.max(maxAz, az);
        minR = Math.min(minR, pose.radius);
        maxR = Math.max(maxR, pose.radius);
        // 아주 느리게: 카메라가 초속 0.4m를 넘지 않는다.
        expect(eyeDistance(prev, pose) / dt, `${screen} t=${t.toFixed(1)}`).toBeLessThan(0.4);
        expect(inside(screenBox(pose, TALL, 16 / 9), shot.frame), `${screen} t=${t.toFixed(1)}`).toBe(true);
        prev = pose;
      }
      expect(maxAz - minAz, screen).toBeGreaterThan(shot.sway * 1.9);
      expect(maxAz - minAz, screen).toBeLessThan(shot.sway * 2 + 0.01);
      // 살짝 달리 인: 거리가 실제로 변한다.
      expect(maxR / minR, screen).toBeGreaterThan(1.01);
    }
  });

  it('카메라는 늘 열린 쪽(트랙 가운데 쪽)에 있고, 반대쪽이 열려 있으면 거울상으로 간다', () => {
    const right: StageRoom = openSide(3, 16.3, 16.3);
    expect(ROOM.side).toBe(1);
    expect(right.side).toBe(-1);
    for (const screen of STAGE_SCREENS)
      for (const aspect of ASPECTS) {
        expect(stageEye(solve(screen, TALL, aspect)).left, screen).toBeGreaterThan(1.5);
        const mirrored = solve(screen, TALL, aspect, 0, right);
        expect(stageEye(mirrored).left, screen).toBeLessThan(-1.5);
        // 거울상이어도 차는 같은 구도 영역에 들어온다.
        expect(inside(screenBox(mirrored, TALL, aspect), MENU_SHOTS[screen].frame), screen).toBe(true);
      }
  });

  it('열린 쪽 벽을 넘지 않는다: 여유가 모자라면 물러나는 대신 화각을 넓힌다', () => {
    for (const screen of STAGE_SCREENS)
      for (const aspect of ASPECTS) {
        const pose = solve(screen, TALL, aspect);
        expect(stageEye(pose).left, `${screen} ${aspect.toFixed(2)}`).toBeLessThanOrEqual(ROOM.reach + 0.05);
      }
    const tight: StageRoom = { side: 1, reach: 7 };
    const free = solve('garage', TALL, 4 / 3);
    const pose = solve('garage', TALL, 4 / 3, 0, tight);
    expect(stageEye(free).left).toBeGreaterThan(7);
    expect(stageEye(pose).left).toBeLessThanOrEqual(7.05);
    expect(pose.fov).toBeGreaterThan(free.fov);
    expect(inside(screenBox(pose, TALL, 4 / 3), MENU_SHOTS.garage.frame)).toBe(true);
  });

  it('세로로 긴 창처럼 극단적인 화면비에서도 차가 구도 영역에 들어오고 값이 깨지지 않는다', () => {
    for (const screen of STAGE_SCREENS)
      for (const aspect of [9 / 16, 1, 32 / 9]) {
        const pose = solve(screen, TALL, aspect);
        for (const v of [pose.azimuth, pose.radius, pose.height, pose.pan, pose.tilt, pose.fov]) expect(Number.isFinite(v), `${screen} ${aspect}`).toBe(true);
        expect(pose.fov, `${screen} ${aspect}`).toBeLessThanOrEqual(STAGE.maxFov + 1e-6);
        expect(stageEye(pose).left, `${screen} ${aspect}`).toBeLessThanOrEqual(ROOM.reach + 0.05);
        expect(inside(screenBox(pose, TALL, aspect), MENU_SHOTS[screen].frame), `${screen} ${aspect}`).toBe(true);
      }
  });

  it('열린 쪽이 아주 좁아도 카메라가 차에 파묻히지 않는다: 최소 거리를 지키고 화각은 상한을 넘지 않는다', () => {
    const none: StageRoom = { side: 1, reach: 1 };
    for (const screen of STAGE_SCREENS) {
      const pose = solve(screen, TALL, 16 / 9, 0, none);
      expect(pose.radius, screen).toBeGreaterThanOrEqual(STAGE.minRadius - 0.05);
      expect(pose.fov, screen).toBeLessThanOrEqual(STAGE.maxFov + 1e-6);
      expect(pose.fov, screen).toBeGreaterThan(MENU_SHOTS[screen].fov);
      expect(distanceToBox(pose, TALL), screen).toBeGreaterThan(2);
      expect(inside(screenBox(pose, TALL, 16 / 9), MENU_SHOTS[screen].frame), screen).toBe(true);
    }
  });
});

describe('메뉴 배경 화면 전환', () => {
  it('감속 곡선: 0에서 1로 단조 증가하고 앞쪽에서 대부분 움직인다', () => {
    expect(stageEase(0)).toBe(0);
    expect(stageEase(1)).toBe(1);
    expect(stageEase(-1)).toBe(0);
    expect(stageEase(2)).toBe(1);
    let prev = 0;
    for (let u = 0.01; u <= 1; u += 0.01) {
      const e = stageEase(u);
      expect(e).toBeGreaterThanOrEqual(prev);
      prev = e;
    }
    expect(stageEase(0.5)).toBeGreaterThan(0.75);
    // 끝에서 천천히 멈춘다.
    expect(1 - stageEase(0.9)).toBeLessThan(0.02);
  });

  it('화면이 바뀌면 약 0.9초 동안 옮겨 가 새 구도에 수렴한다', () => {
    expect(STAGE.move).toBeCloseTo(0.9, 1);
    for (const from of STAGE_SCREENS)
      for (const to of STAGE_SCREENS) {
        if (from === to) continue;
        const s = stageOf(from);
        s.setScreen(to);
        expect(s.screen).toBe(to);
        expect(s.moving).toBe(true);
        const dt = 1 / 120;
        let pose = s.update(0, 16 / 9);
        for (let t = 0; t < STAGE.move + 0.05; t += dt) pose = s.update(dt, 16 / 9);
        expect(s.moving).toBe(false);
        const want = stageOf(to);
        // 숨쉬기 시계가 조금 흘렀으니 느슨하게 비교한다.
        expect(eyeDistance(pose, want.update(0, 16 / 9)), `${from}→${to}`).toBeLessThan(0.5);
        expect(inside(screenBox(pose, TALL, 16 / 9), MENU_SHOTS[to].frame), `${from}→${to}`).toBe(true);
      }
  });

  it('전환 내내 연속이고(튀지 않음) 차 상자 밖·지면 위·열린 쪽에 머문다', () => {
    const dt = 1 / 120;
    for (const from of STAGE_SCREENS)
      for (const to of STAGE_SCREENS) {
        if (from === to) continue;
        for (const car of [SMALL, TALL]) {
          const s = stageOf(from, car);
          const start = { ...s.update(0, 16 / 9) };
          s.setScreen(to);
          let prev = { ...s.update(0, 16 / 9) };
          // 전환을 시작한 프레임에 튀지 않는다.
          expect(eyeDistance(start, prev), `${from}→${to}`).toBeLessThan(1e-6);
          let first = true;
          for (let t = 0; t < STAGE.move + 0.1; t += dt) {
            const pose = s.update(dt, 16 / 9);
            const step = eyeDistance(prev, pose);
            // 가장 긴 이동(약 130° 호)도 프레임 사이 1m 미만, 첫 프레임은 살며시 출발.
            expect(step, `${from}→${to} t=${t.toFixed(3)}`).toBeLessThan(1);
            if (first) expect(step, `${from}→${to} 첫 프레임`).toBeLessThan(0.05);
            first = false;
            expect(Math.abs(pose.pan - prev.pan), `${from}→${to}`).toBeLessThan(2 * DEG);
            expect(Math.abs(pose.fov - prev.fov), `${from}→${to}`).toBeLessThan(1);
            expect(distanceToBox(pose, car), `${from}→${to} t=${t.toFixed(3)}`).toBeGreaterThan(4);
            const eye = stageEye(pose);
            expect(eye.up, `${from}→${to}`).toBeGreaterThanOrEqual(STAGE.minHeight);
            expect(eye.left, `${from}→${to} t=${t.toFixed(3)}`).toBeGreaterThan(1.5);
            expect(eye.left, `${from}→${to}`).toBeLessThanOrEqual(ROOM.reach + 0.05);
            prev = { ...pose };
          }
        }
      }
  });

  it('전환 도중 다른 화면으로 바뀌면 그 자리에서 이어 간다', () => {
    const s = stageOf('title');
    s.setScreen('setup');
    const dt = 1 / 120;
    let pose = s.update(0, 16 / 9);
    for (let t = 0; t < 0.3; t += dt) pose = s.update(dt, 16 / 9);
    const mid = { ...pose };
    s.setScreen('garage');
    const next = s.update(0, 16 / 9);
    expect(eyeDistance(mid, next)).toBeLessThan(1e-6);
    expect(Math.abs(next.pan - mid.pan)).toBeLessThan(1e-9);
    for (let t = 0; t < STAGE.move + 0.05; t += dt) pose = s.update(dt, 16 / 9);
    expect(inside(screenBox(pose, TALL, 16 / 9), MENU_SHOTS.garage.frame)).toBe(true);
    expect(s.moving).toBe(false);
  });

  it('같은 화면을 다시 지정하면 전환을 새로 시작하지 않는다', () => {
    const s = stageOf('garage');
    s.setScreen('garage');
    expect(s.moving).toBe(false);
  });

  it('snap이면 곧바로 그 구도다(레이스에서 메뉴로 돌아온 첫 프레임)', () => {
    const s = stageOf('setup');
    s.setScreen('main', true);
    expect(s.moving).toBe(false);
    expect(close(s.update(0, 16 / 9), stageOf('main').update(0, 16 / 9))).toBe(true);
  });

  it('한 번도 그리지 않은 상태에서 화면을 지정하면 전환 없이 그 구도에서 시작한다', () => {
    const s = new MenuStage('title');
    s.setRoom(ROOM);
    s.setCar(TALL, true);
    s.setScreen('garage');
    expect(s.moving).toBe(false);
    expect(inside(screenBox(s.update(1 / 60, 16 / 9), TALL, 16 / 9), MENU_SHOTS.garage.frame)).toBe(true);
  });

  it('차를 바꾸면 구도는 유지한 채 카메라가 부드럽게 다시 맞춘다', () => {
    const s = stageOf('garage', SMALL);
    const before = { ...s.update(0, 16 / 9) };
    s.setCar(TALL);
    const dt = 1 / 120;
    let prev = { ...s.update(0, 16 / 9) };
    expect(eyeDistance(before, prev)).toBeLessThan(1e-6);
    let pose = prev;
    for (let t = 0; t < 1.2; t += dt) {
      pose = s.update(dt, 16 / 9);
      // 한 번에 건너뛰지 않는다(거리 차 약 1.4m를 0.5초쯤에 걸쳐).
      expect(eyeDistance(prev, pose)).toBeLessThan(0.12);
      prev = { ...pose };
    }
    expect(s.moving).toBe(false);
    expect(pose.radius).toBeGreaterThan(before.radius + 0.5);
    const box = screenBox(pose, TALL, 16 / 9);
    const f = MENU_SHOTS.garage.frame;
    expect(inside(box, f, 5e-3)).toBe(true);
    expect((box.x1 - box.x0) / (f.x1 - f.x0)).toBeGreaterThan(0.97);
  });

  it('화면비가 바뀌면(창 크기) 그 프레임부터 새 화면비에 맞춘다', () => {
    const s = stageOf('garage');
    const pose = s.update(1 / 60, 4 / 3);
    expect(inside(screenBox(pose, TALL, 4 / 3), MENU_SHOTS.garage.frame)).toBe(true);
  });
});

describe('메뉴 배경 첫 등장(장면이 처음 밝아질 때 카메라가 천천히 다가온다)', () => {
  const dt = 1 / 120;

  it('arrive: 지금 구도보다 물러나고 앞쪽으로 비켜난 데서 출발해, 약 arrive.duration초 동안 다가가 그 구도에 수렴한다', () => {
    for (const screen of ['title', 'main'] as const) {
      const s = stageOf(screen);
      const rest = { ...s.update(0, 16 / 9) };
      s.arrive();
      const start = { ...s.update(0, 16 / 9) };
      expect(s.moving, screen).toBe(true);
      expect(start.radius, screen).toBeGreaterThan(rest.radius * 1.15);
      // 방위각이 차 앞쪽(0)에 더 가깝다: 다가오며 옆으로 돈다.
      expect(Math.abs(start.azimuth), screen).toBeLessThan(Math.abs(rest.azimuth) - 5 * DEG);
      let pose = start;
      let t = 0;
      while (s.moving) {
        pose = s.update(dt, 16 / 9);
        t += dt;
      }
      expect(t, screen).toBeCloseTo(STAGE.arrive.duration, 1);
      expect(STAGE.arrive.duration).toBeGreaterThan(2.5);
      expect(inside(screenBox(pose, TALL, 16 / 9), MENU_SHOTS[screen].frame), screen).toBe(true);
    }
  });

  it('다가오는 내내 느리고 끊김 없으며, 차는 UI 자리 밖·화면 안에 있고 카메라는 차 상자 밖·열린 쪽 벽 안에 있다', () => {
    for (const screen of ['title', 'main'] as const)
      for (const car of [SMALL, TALL, WIDE])
        for (const aspect of ASPECTS) {
          const s = stageOf(screen, car, aspect);
          s.arrive();
          let prev = { ...s.update(0, aspect) };
          let first = true;
          while (s.moving) {
            const pose = s.update(dt, aspect);
            const step = eyeDistance(prev, pose);
            expect(step, `${screen} 한 프레임 이동`).toBeLessThan(0.05);
            if (first) expect(step, `${screen} 첫 프레임은 살며시`).toBeLessThan(0.005);
            first = false;
            expect(inside(screenBox(pose, car, aspect), safeArea(screen)), `${screen} ${aspect.toFixed(2)}`).toBe(true);
            expect(distanceToBox(pose, car)).toBeGreaterThan(4);
            const eye = stageEye(pose);
            expect(eye.up).toBeGreaterThanOrEqual(STAGE.minHeight);
            expect(eye.left).toBeGreaterThan(1.5);
            expect(eye.left).toBeLessThanOrEqual(ROOM.reach + 0.05);
            prev = { ...pose };
          }
        }
  });

  it('다가오는 도중 화면이 바뀌면 그 자리에서 보통 전환(약 0.9초)으로 이어 간다', () => {
    const s = stageOf('title');
    s.arrive();
    let pose = s.update(0, 16 / 9);
    for (let t = 0; t < 0.5; t += dt) pose = s.update(dt, 16 / 9);
    const mid = { ...pose };
    s.setScreen('main');
    expect(eyeDistance(mid, s.update(0, 16 / 9))).toBeLessThan(1e-6);
    for (let t = 0; t < STAGE.move + 0.05; t += dt) pose = s.update(dt, 16 / 9);
    expect(s.moving).toBe(false);
    expect(inside(screenBox(pose, TALL, 16 / 9), MENU_SHOTS.main.frame)).toBe(true);
  });

  it('다가오기를 기다리는 동안(arrive 뒤 첫 프레임 전) 화면이 바뀌면 그 화면 구도로 다가온다 — 호 이동으로 바뀌지 않는다', () => {
    // 품질을 바꿔 다시 연 바로 출발이 로그인 문에 걸리면 밝아지는 그 순간 타이틀 대신 메인(그 위 계정 화면)이 뜬다.
    const s = stageOf('title');
    // 가림막 아래서 시계가 쌓인 뒤에 다가오기를 시작한다(arrive가 시계를 0으로 되돌려야 한다).
    s.update(0.5, 16 / 9);
    s.arrive();
    s.setScreen('main');
    const want = stageOf('main');
    want.arrive();
    expect(close(s.update(0, 16 / 9), want.update(0, 16 / 9))).toBe(true);
    expect(s.moving).toBe(true);
    for (let t = 0; t < STAGE.arrive.duration + 0.05; t += dt) expect(close(s.update(dt, 16 / 9), want.update(dt, 16 / 9))).toBe(true);
    expect(s.moving).toBe(false);
  });

  it('움직임 줄이기에서는 다가오지 않는다(그 구도 그대로)', () => {
    const s = stageOf('title');
    s.setReducedMotion(true);
    const rest = { ...s.update(1 / 60, 16 / 9) };
    s.arrive();
    expect(close(s.update(1 / 60, 16 / 9), rest)).toBe(true);
    expect(s.moving).toBe(false);
  });
});

describe('메뉴 배경 전조등', () => {
  it('노면에 떨구는 빛은 끈다: 차 코가 UI 쪽(화면 왼쪽)을 향해 빛 웅덩이가 글자 뒤에 고인다(램프 자체의 발광은 그대로)', () => {
    // 모든 구도에서 카메라는 열린 쪽에 있고 차는 화면 오른쪽에 놓인다 → 차 앞 노면은 UI가 놓이는 왼쪽·아래다.
    for (const screen of STAGE_SCREENS) expect(MENU_SHOTS[screen].frame.x0, screen).toBeGreaterThanOrEqual(STAGE.uiLeft);
    expect(STAGE.roadLight).toBe(0);
  });
});

describe('메뉴 배경 초점(얕은 피사계 심도)', () => {
  /** 차 상자(여유 포함) 여덟 꼭짓점의 카메라 축 거리 중 가장 먼 값. */
  function farthest(pose: StagePose, car: StageCar): number {
    let far = -Infinity;
    for (const a of [-1, 1])
      for (const l of [-1, 1])
        for (const up of [0, car.height + STAGE.pad.up]) far = Math.max(far, stageDepth(pose, car, a * (car.length / 2 + STAGE.pad.ahead), l * (car.width / 2 + STAGE.pad.side), up));
    return far;
  }

  it('차 전체가 초점 안이다: 차 상자 여덟 꼭짓점 모두 흐려지기 시작하는 거리보다 가깝고, 그 바로 뒤(1m 안)부터 흐려진다', () => {
    for (const screen of STAGE_SCREENS)
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          const pose = solve(screen, car, aspect);
          const f = stageFocus(pose, car);
          const far = farthest(pose, car);
          expect(f.start, `${screen} ${spec.id}`).toBeGreaterThan(far);
          expect(f.start - far, `${screen} ${spec.id}`).toBeLessThan(1);
          expect(focusCoc(far, f.start, f.range), `${screen} ${spec.id}`).toBe(0);
          expect(f.range).toBeGreaterThan(8);
        }
  });

  it('카메라 축 거리: 차 상자 가운데는 카메라에서 (수평 거리, 높이 차)만큼 떨어져 있고, 차 뒤쪽 점이 더 멀다', () => {
    const pose = solve('garage', TALL);
    // 시선을 돌리지 않았다면 가운데의 축 거리 = 직선 거리. 돌린 만큼(pan·tilt) 조금 짧다.
    const straight = Math.hypot(pose.radius, pose.height - TALL.height / 2);
    const mid = stageDepth(pose, TALL, 0, 0, TALL.height / 2);
    expect(mid).toBeLessThanOrEqual(straight + 1e-9);
    expect(mid).toBeGreaterThan(straight * 0.9);
    // 카메라는 차 왼쪽에 있다: 차 오른쪽(관중석 쪽)으로 갈수록 멀다.
    expect(stageDepth(pose, TALL, 0, -13.3, 1.5)).toBeGreaterThan(mid + 8);
  });

  it('옆·앞에서 보는 숏(타이틀·메인·차고): 차 너머 관중석 앞벽과 관중은 절반 넘게 흐리다', () => {
    for (const screen of ['title', 'main', 'garage'] as const)
      for (const car of [SMALL, WIDE, TALL])
        for (const aspect of ASPECTS) {
          const pose = solve(screen, car, aspect);
          const f = stageFocus(pose, car);
          expect(f.strength, screen).toBeGreaterThan(0.5);
          // 차 오른쪽 벽(13.3m)·그 뒤 앞벽 광고판(15.6m)·관중석 가운데 줄(22m, 높이 6m).
          for (const [left, up] of [
            [-15.6, 1.5],
            [-22, 6],
          ] as const) {
            const coc = focusCoc(stageDepth(pose, car, 0, left, up), f.start, f.range) * f.strength;
            expect(coc, `${screen} ${aspect.toFixed(2)} ${left}`).toBeGreaterThan(0.5);
          }
        }
  });

  it('레이스 설정은 흐리지 않는다(시간대·날씨를 고르는 넓은 숏: 장면이 주인공), 나머지 화면은 흐린다', () => {
    expect(MENU_SHOTS.setup.blur).toBe(0);
    expect(stageFocus(solve('setup', TALL), TALL).strength).toBe(0);
    for (const screen of STAGE_SCREENS) if (screen !== 'setup') expect(MENU_SHOTS[screen].blur, screen).toBeGreaterThan(0.5);
  });

  it('숨쉬기 동안에도 차는 초점 안에 머문다', () => {
    for (const screen of STAGE_SCREENS)
      for (let t = 0; t <= 120; t += 1.5) {
        const pose = solve(screen, TALL, 16 / 9, t);
        expect(stageFocus(pose, TALL).start, `${screen} t=${t}`).toBeGreaterThan(farthest(pose, TALL));
      }
  });

  it('화면 전환 동안 세기가 튀지 않고 이어지며, 차는 내내 초점 안이다', () => {
    const dt = 1 / 120;
    for (const [from, to] of [
      ['main', 'setup'],
      ['setup', 'garage'],
      ['title', 'records'],
    ] as const) {
      const s = stageOf(from);
      let prev = stageFocus(s.update(0, 16 / 9), TALL).strength;
      expect(prev).toBe(MENU_SHOTS[from].blur);
      s.setScreen(to);
      for (let t = 0; t < STAGE.move + 0.05; t += dt) {
        const pose = s.update(dt, 16 / 9);
        const f = stageFocus(pose, TALL);
        expect(Math.abs(f.strength - prev), `${from}→${to}`).toBeLessThan(0.05);
        expect(f.start, `${from}→${to}`).toBeGreaterThan(farthest(pose, TALL));
        prev = f.strength;
      }
      expect(prev).toBeCloseTo(MENU_SHOTS[to].blur, 6);
    }
  });
});

describe('움직임 줄이기(prefers-reduced-motion)', () => {
  function stillStage(screen: StageScreen, car = TALL): MenuStage {
    const s = stageOf(screen, car);
    s.setReducedMotion(true);
    return s;
  }

  it('화면이 바뀌면 미끄러지지 않고 다음 프레임에 곧바로 새 구도다', () => {
    for (const from of STAGE_SCREENS)
      for (const to of STAGE_SCREENS) {
        if (from === to) continue;
        const s = stillStage(from);
        s.update(1 / 60, 16 / 9);
        s.setScreen(to);
        expect(s.screen).toBe(to);
        expect(s.moving, `${from}→${to}`).toBe(false);
        expect(close(s.update(1 / 60, 16 / 9), stageOf(to).update(0, 16 / 9)), `${from}→${to}`).toBe(true);
      }
  });

  it('머무는 동안 숨쉬기(좌우 왕복·달리 인)가 없다: 자세가 변하지 않는다', () => {
    for (const screen of STAGE_SCREENS) {
      const s = stillStage(screen);
      const first = { ...s.update(1 / 60, 16 / 9) };
      let pose = first;
      for (let t = 0; t < 60; t += 0.5) pose = s.update(0.5, 16 / 9);
      expect(close(pose, first), screen).toBe(true);
      // 멈춘 구도에서도 차는 구도 영역 안에 있다.
      expect(inside(screenBox(pose, TALL, 16 / 9), MENU_SHOTS[screen].frame), screen).toBe(true);
    }
  });

  it('차를 바꿔도 카메라가 따라 미끄러지지 않고 곧바로 새 치수에 맞춘다', () => {
    const s = stillStage('garage', SMALL);
    s.update(1 / 60, 16 / 9);
    s.setCar(TALL);
    expect(close(s.update(1 / 60, 16 / 9), stageOf('garage', TALL).update(0, 16 / 9))).toBe(true);
  });

  it('전환 도중에 켜면 그 자리에서 끝 구도로 간다', () => {
    const s = stageOf('title');
    s.setScreen('setup');
    for (let t = 0; t < 0.3; t += 1 / 120) s.update(1 / 120, 16 / 9);
    expect(s.moving).toBe(true);
    s.setReducedMotion(true);
    expect(s.moving).toBe(false);
    expect(close(s.update(1 / 60, 16 / 9), stageOf('setup').update(0, 16 / 9))).toBe(true);
  });

  it('끄면 다시 전환하고 숨쉰다', () => {
    const s = stillStage('main');
    s.setReducedMotion(false);
    const rest = { ...s.update(1 / 60, 16 / 9) };
    let pose = rest;
    for (let t = 0; t < 5; t += 0.1) pose = s.update(0.1, 16 / 9);
    expect(close(pose, rest)).toBe(false);
    s.setScreen('garage');
    expect(s.moving).toBe(true);
  });
});

describe('메뉴 배경 좌표·보조', () => {
  it('차 상자 가운데는 무게중심(차 원점)에서 축거 가운데 쪽으로 치우친다', () => {
    const rear = stageCar({ dims: { length: 4.5, width: 1.9, height: 1.3, wheelbase: 2.5 }, weightFront: 0.4 });
    expect(rear).toMatchObject({ length: 4.5, width: 1.9, height: 1.3 });
    expect(rear.centerAhead).toBeCloseTo(0.25, 6);
    const front = stageCar({ dims: { length: 4.8, width: 1.9, height: 1.4, wheelbase: 2.7 }, weightFront: 0.57 });
    expect(front.centerAhead).toBeCloseTo(-0.189, 3);
  });

  it('월드 변환: 차 위치·방향을 따라가고, 카메라는 차 상자 가운데 기준 방위각·거리·높이에 놓인다', () => {
    const pose = solve('title', TALL);
    for (const yaw of [0, 0.7, Math.PI / 2, -2.4]) {
      const at: CarPose = { x: 120, y: 3.5, z: -40, yaw };
      const cam = stageToWorld(pose, TALL, at, newPose());
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const dx = cam.position.x - (at.x + fx * TALL.centerAhead);
      const dz = cam.position.z - (at.z + fz * TALL.centerAhead);
      const ahead = dx * fx + dz * fz;
      // 왼쪽 = (fz, −fx)
      const left = dx * fz - dz * fx;
      const eye = stageEye(pose);
      expect(ahead).toBeCloseTo(eye.ahead, 6);
      expect(left).toBeCloseTo(eye.left, 6);
      expect(cam.position.y - at.y).toBeCloseTo(pose.height, 6);
      expect(Math.hypot(ahead, left)).toBeCloseTo(pose.radius, 6);
      expect(Math.atan2(left, ahead)).toBeCloseTo(pose.azimuth, 6);
      expect(cam.fov).toBe(pose.fov);
      expect(cam.roll).toBe(0);
      // 바라보는 점은 카메라 앞쪽에 충분히 떨어져 있다.
      expect(Math.hypot(cam.look.x - cam.position.x, cam.look.y - cam.position.y, cam.look.z - cam.position.z)).toBeGreaterThan(3);
    }
  });

  it('월드 변환한 카메라로 직접 투영해도 차 상자가 구도 영역에 들어온다(좌우가 뒤집히지 않았다)', () => {
    const at: CarPose = { x: -3, y: 0.94, z: -86, yaw: 0.4 };
    for (const screen of STAGE_SCREENS) {
      const aspect = 16 / 9;
      const pose = solve(screen, TALL, aspect);
      const cam = stageToWorld(pose, TALL, at, newPose());
      // three.js lookAt과 같은 기준: 앞 = look − position, 오른쪽 = 앞 × 위(0,1,0), 위 = 오른쪽 × 앞.
      const f = norm({ x: cam.look.x - cam.position.x, y: cam.look.y - cam.position.y, z: cam.look.z - cam.position.z });
      const r = norm({ x: -f.z, y: 0, z: f.x });
      const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
      const tan = Math.tan((cam.fov * DEG) / 2);
      const fx = Math.sin(at.yaw);
      const fz = Math.cos(at.yaw);
      const box: ScreenRect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const a of [-1, 1])
        for (const l of [-1, 1])
          for (const h of [0, 1]) {
            const ahead = TALL.centerAhead + a * (TALL.length / 2 + STAGE.pad.ahead);
            const left = l * (TALL.width / 2 + STAGE.pad.side);
            const p = { x: at.x + fx * ahead + fz * left - cam.position.x, y: at.y + h * (TALL.height + STAGE.pad.up) - cam.position.y, z: at.z + fz * ahead - fx * left - cam.position.z };
            const depth = p.x * f.x + p.y * f.y + p.z * f.z;
            const sx = 0.5 + (0.5 * (p.x * r.x + p.y * r.y + p.z * r.z)) / depth / (tan * aspect);
            const sy = 0.5 - (0.5 * (p.x * u.x + p.y * u.y + p.z * u.z)) / depth / tan;
            box.x0 = Math.min(box.x0, sx);
            box.x1 = Math.max(box.x1, sx);
            box.y0 = Math.min(box.y0, sy);
            box.y1 = Math.max(box.y1, sy);
          }
      expect(inside(box, MENU_SHOTS[screen].frame), `${screen} ${JSON.stringify(box)}`).toBe(true);
    }
  });

  it('구도가 있는 화면만 가려낸다(일시정지·결과는 레이스 장면 위라 해당 없음)', () => {
    for (const s of STAGE_SCREENS) expect(isStageScreen(s)).toBe(true);
    expect(STAGE_SCREENS).toHaveLength(8);
    expect(isStageScreen('pause')).toBe(false);
    expect(isStageScreen('results')).toBe(false);
  });

  it('기록 도전 설정은 레이스 설정과 같은 구도(같은 부품·실시간 배경), 일시정지·결과는 구도 없음', () => {
    expect(stageFor('challenge')).toBe('setup');
    for (const s of STAGE_SCREENS) expect(stageFor(s)).toBe(s);
    expect(stageFor('pause')).toBeNull();
    expect(stageFor('results')).toBeNull();
    expect(stageFor('quality')).toBeNull();
    // 계정 화면: 결과 화면에서 열어도 레이스 끝 장면이 그대로여야 한다(카메라를 옮기지 않는다)
    expect(stageFor('account')).toBeNull();
    expect(stageRivalsAfter('account', true)).toBe(true);
    expect(stageRivalsAfter('account', false)).toBe(false);
  });

  it('기록 도전 설정·랭킹 배경에는 상대 차를 세우지 않는다(혼자 달리는 모드 — 상대와 겨루는 줄로 읽히지 않게)', () => {
    expect(stageShowsRivals('challenge')).toBe(false);
    expect(stageShowsRivals('leaderboard')).toBe(false);
    for (const s of STAGE_SCREENS) if (s !== 'leaderboard') expect(stageShowsRivals(s), s).toBe(true);
  });

  it('구도가 없는 화면(품질 안내·일시정지·결과)은 상대 차 보이기를 바꾸지 않는다 — 기록 도전 설정에서 품질 안내로 가도 숨긴 채', () => {
    let shown = stageRivalsAfter('setup', true);
    expect(shown).toBe(true);
    shown = stageRivalsAfter('challenge', shown);
    expect(shown).toBe(false);
    for (const s of ['quality', 'pause', 'results']) expect(stageRivalsAfter(s, shown), s).toBe(false);
    expect(stageRivalsAfter('quality', true)).toBe(true);
    expect(stageRivalsAfter('main', false)).toBe(true);
  });

  it('열린 쪽: 벽까지 더 먼 쪽을 고르고, 벽 앞 여유를 뺀 거리까지만 나간다', () => {
    const left = openSide(-3, 16.3, 16.3);
    expect(left.side).toBe(1);
    expect(left.reach).toBeCloseTo(19.3 - STAGE.wallGap, 6);
    const right = openSide(-3, 6, 16.3);
    expect(right.side).toBe(-1);
    expect(right.reach).toBeCloseTo(13.3 - STAGE.wallGap, 6);
  });

  it('카메라 자리나 구도에 걸리는 AI 차만 숨긴다: 열린 쪽 옆줄의 바로 앞뒤 차와 같은 줄 바로 뒤차', () => {
    // 도심 그리드: 같은 줄은 16m 간격, 옆줄(왼쪽 6m)은 8m 앞뒤.
    expect(inCameraZone(ROOM, 8, 6)).toBe(true);
    expect(inCameraZone(ROOM, -8, 6)).toBe(true);
    // 같은 줄 바로 뒤차는 앞 3/4 숏의 화면 오른쪽 가장자리에 코만 걸린다.
    expect(inCameraZone(ROOM, -16, 0)).toBe(true);
    // 앞쪽 그리드와 멀리 뒤는 분위기로 남긴다(뒤에서 보는 숏에 보인다).
    expect(inCameraZone(ROOM, 16, 0)).toBe(false);
    expect(inCameraZone(ROOM, 24, 6)).toBe(false);
    expect(inCameraZone(ROOM, 32, 0)).toBe(false);
    expect(inCameraZone(ROOM, -24, 6)).toBe(false);
    expect(inCameraZone(ROOM, -32, 0)).toBe(false);
    // 반대쪽이 열려 있으면 그쪽 옆줄.
    const right: StageRoom = { side: -1, reach: 15 };
    expect(inCameraZone(right, 8, -6)).toBe(true);
    expect(inCameraZone(right, 8, 6)).toBe(false);
    expect(inCameraZone(right, -16, 0)).toBe(true);
  });
});

describe('미리보기 값 모아 적용하기', () => {
  it('값을 빠르게 넘기면 마지막 값만, 멈춘 뒤 잠깐 지나 한 번 나온다', () => {
    const s = new Settled<string>(0.15);
    expect(s.update(1)).toBeUndefined();
    s.push('day');
    expect(s.pending).toBe(true);
    expect(s.update(0.1)).toBeUndefined();
    s.push('sunset');
    expect(s.update(0.1)).toBeUndefined();
    s.push('night');
    expect(s.update(0.1)).toBeUndefined();
    expect(s.update(0.06)).toBe('night');
    expect(s.pending).toBe(false);
    expect(s.update(1)).toBeUndefined();
  });

  it('기다리는 시간은 약 150ms다(한 프레임이 길어도 다음 프레임에는 나온다)', () => {
    expect(STAGE.previewDelay).toBeCloseTo(0.15, 2);
    const s = new Settled<number>(STAGE.previewDelay);
    s.push(7);
    expect(s.update(0.1)).toBeUndefined();
    expect(s.update(0.1)).toBe(7);
  });

  it('취소하면 나오지 않는다', () => {
    const s = new Settled<string>(0.15);
    s.push('rain');
    s.cancel();
    expect(s.pending).toBe(false);
    expect(s.update(1)).toBeUndefined();
  });
});

function norm(v: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const n = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}
