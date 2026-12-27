import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG } from '../core/math';
import { CARS } from '../data/cars';
import { CANYON_CIRCUIT } from '../data/tracks/canyon';
import { newPose } from '../render/camera/cinematic';
import { CANYON_META } from '../render/track/scenery/canyon/meta';
import { canyonSite } from '../render/track/scenery/canyon/site';
import { unpackHeights } from '../render/track/scenery/land/heightCodec';
import { gridSlots } from '../sim/race/session';
import { buildTrack } from '../sim/track/track';
import { MENU_SHOTS, MenuStage, STAGE, TRACK_SHOTS, boardEdge, openSide, screenBox, shotFor, solveShot, stageShowsRivals, stageCar, stageToWorld, newStagePose, turnedOrigin, type StagePose, type StageScreen } from './menuStage';

const ASPECTS = [16 / 9, 21 / 9, 4 / 3];
/** 절벽을 담는 화면. 레이스 설정은 원래 절벽을 바라보는 구도라 그대로다. */
const SCREENS = ['title', 'main', 'garage', 'records', 'settings', 'credits', 'leaderboard'] as const;
const READING = ['records', 'settings', 'credits', 'leaderboard'] as const;

describe('레드 캐니언을 골랐을 때의 메뉴 배경', () => {
  const track = buildTrack(CANYON_CIRCUIT.layout);
  const { startS } = CANYON_CIRCUIT;
  // 메뉴 배경은 늘 여덟 대가 선 그리드이고 내 차는 오른쪽 줄 뒤쪽이다(Game.startRace).
  const slot = gridSlots(8, startS, track.length)[4]!;
  const i = Math.round(slot.s / track.spacing) % track.count;
  const room = openSide(slot.lateral, track.wallLeft[i]!, track.wallRight[i]!);
  const at = { x: track.px[i]! + track.lx[i]! * slot.lateral, y: track.py[i]!, z: track.pz[i]! + track.lz[i]! * slot.lateral, yaw: Math.atan2(track.tx[i]!, track.tz[i]!) };
  const { pit } = canyonSite(track, startS);
  const h = unpackHeights(readFileSync('public/assets/canyon/height.bin'), CANYON_META.height);
  const camera = (screen: StageScreen): { from: { x: number; y: number; z: number }; axes: number[][]; tan: number } => {
    const car = stageCar(CARS[0]!);
    const cam = stageToWorld(solveShot(shotFor(screen, 1920, 1080, 'canyon'), car, 16 / 9, room, 0, newStagePose()), car, at, newPose());
    const f = [cam.look.x - cam.position.x, cam.look.y - cam.position.y, cam.look.z - cam.position.z];
    const n = Math.hypot(...f);
    const [fx, fy, fz] = f.map((v) => v / n) as [number, number, number];
    const flat = Math.hypot(fx, fz);
    return { from: { ...cam.position }, axes: [[-fz / flat, 0, fx / flat], [(-fx * fy) / flat, flat, (-fz * fy) / flat], [fx, fy, fz]], tan: Math.tan((cam.fov * DEG) / 2) };
  };
  /** 월드 점의 화면 자리(왼쪽 위 0,0). */
  const seen = (screen: StageScreen, x: number, y: number, z: number): { x: number; y: number } => {
    const { from, axes, tan } = camera(screen);
    const d = [x - from.x, y - from.y, z - from.z];
    const [right, up, depth] = axes.map((a) => a[0]! * d[0]! + a[1]! * d[1]! + a[2]! * d[2]!) as [number, number, number];
    expect(depth).toBeGreaterThan(0);
    return { x: 0.5 + (0.5 * right) / depth / tan / (16 / 9), y: 0.5 - (0.5 * up) / depth / tan };
  };
  /** 화면의 세로줄 u(0~1)에서 땅과 바위가 올라오는 끝(위 0 ~ 아래 1): 구운 높이를 그 줄을 따라 훑는다. */
  const rockTop = (screen: StageScreen, u: number): number => {
    const { from, axes, tan } = camera(screen);
    const side = (u - 0.5) * 2 * tan * (16 / 9);
    const [x, z] = [axes[2]![0]! + axes[0]![0]! * side, axes[2]![2]! + axes[0]![2]! * side];
    const l = Math.hypot(x, z);
    let best = 1;
    for (let r = 40; r < 600; r += 2) {
      const [px, pz] = [from.x + (x / l) * r, from.z + (z / l) * r];
      const y = h.data[Math.round((pz - h.z0) / h.step) * h.w + Math.round((px - h.x0) / h.step)];
      if (y !== undefined) best = Math.min(best, seen(screen, px, y, pz).y);
    }
    return best;
  };

  it('레이스 설정은 공통 구도에서 조금만 더 뒤로 돈 것이고(관중석 전광판이 서킷 이름 줄 뒤에 오지 않게), 다른 트랙의 구도는 그대로다', () => {
    expect(Object.keys(TRACK_SHOTS['canyon']!).sort()).toEqual([...SCREENS, 'setup'].sort());
    for (const id of ['canyon', 'alpine']) {
      const { azimuth, ...rest } = shotFor('setup', 1920, 1080, id);
      expect(MENU_SHOTS.setup, id).toMatchObject(rest);
      expect(azimuth - MENU_SHOTS.setup.azimuth, id).toBeGreaterThan(3);
      expect(azimuth, id).toBeLessThan(178);
    }
    for (const screen of SCREENS) expect(shotFor(screen, 1920, 1080, 'coast'), screen).toBe(MENU_SHOTS[screen]);
  });

  it('차 12종 × 화면비 3종: 차가 구도 영역 안에 있고, 영역은 왼쪽 단 · 화면 가장자리 · 차고의 썸네일 띠 · 메인의 「다음 레이스」 카드를 피한다', () => {
    for (const screen of SCREENS) {
      const f = TRACK_SHOTS['canyon']![screen]!.frame;
      expect(f.x0, screen).toBeGreaterThanOrEqual(STAGE.uiLeft);
      expect(f.x1).toBeLessThanOrEqual(1 - STAGE.edge);
      expect(f.y1).toBeLessThanOrEqual(1 - STAGE.edge);
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          const box = screenBox(solveShot(TRACK_SHOTS['canyon']![screen]!, car, aspect, room, 0, newStagePose()), car, aspect);
          expect(box.x0 >= f.x0 - 2e-3 && box.x1 <= f.x1 + 2e-3 && box.y0 >= f.y0 - 2e-3 && box.y1 <= f.y1 + 2e-3, `${screen} ${spec.id} ${aspect}`).toBe(true);
        }
    }
    expect(TRACK_SHOTS['canyon']!.garage!.frame.y1).toBeLessThan(1 - STAGE.garageStrip);
    // 카드 위끝은 1920×1080에서 화면 높이의 67%, 1280×720에서 60%.
    expect(TRACK_SHOTS['canyon']!.main!.frame.y1).toBeLessThan(0.6);
  });

  it('왼쪽 단과 피트 건물 사이로 붉은 절벽이 화면 위쪽까지 솟는다', () => {
    const [s, c] = [Math.sin(pit.yaw), Math.cos(pit.yaw)];
    const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ x: pit.x + (c * a * pit.w) / 2 + (s * b * pit.d) / 2, z: pit.z + (-s * a * pit.w) / 2 + (c * b * pit.d) / 2 })));
    const ahead = corners.filter((p) => (p.x - pit.x) * track.tx[i]! + (p.z - pit.z) * track.tz[i]! > 0);
    expect(ahead).toHaveLength(2);
    for (const screen of SCREENS) {
      const left = Math.min(...ahead.map((p) => seen(screen, p.x, pit.y + pit.h, p.z).x));
      // 본문이 끝나는 곳(0.33)부터 건물까지 절벽이 설 자리.
      expect(left - STAGE.uiBody, screen).toBeGreaterThan(0.12);
      expect(rockTop(screen, left - 0.03), screen).toBeLessThan(0.15);
    }
  });

  it('차고에서는 차가 돌아서서 앞모습을 보인다: 카메라와 함께 부드럽게 돌고, 나가면 되돌아선다. 다른 화면과 다른 트랙은 돌리지 않는다', () => {
    const stage = new MenuStage('main');
    stage.setTrack('canyon');
    stage.setRoom(room);
    stage.setCar(stageCar(CARS[0]!), true);
    const pose = (): StagePose => stage.update(1 / 60, 16 / 9);
    expect(pose().spin).toBe(0);
    for (const [screen, end] of [['garage', Math.PI], ['main', 0]] as const) {
      const from = pose().spin;
      stage.setScreen(screen);
      const seen = Array.from({ length: Math.ceil(STAGE.move * 60) + 2 }, () => pose().spin);
      expect(seen.at(-1)).toBeCloseTo(end, 6);
      for (let k = 1; k < seen.length; k++) {
        expect((seen[k]! - seen[k - 1]!) * Math.sign(end - from), '한 방향으로만').toBeGreaterThanOrEqual(0);
        expect(Math.abs(seen[k]! - seen[k - 1]!), '한 프레임에 확 돌지 않는다').toBeLessThan(0.2);
      }
    }
    // 카메라는 차의 앞 옆을 본다(코에서 40° 안팎).
    const facing = Math.abs(TRACK_SHOTS['canyon']!.garage!.azimuth - 180);
    expect(facing).toBeGreaterThan(25);
    expect(facing).toBeLessThan(55);
    for (const id of ['coast', 'alpine', 'city', 'canyon']) for (const screen of [...SCREENS, 'setup'] as const) expect(shotFor(screen, 1920, 1080, id).turned === true, `${id} ${screen}`).toBe(id === 'canyon' && screen === 'garage');
  });

  it('돌아선 차도 상자의 가운데는 그대로다(구도가 밀리지 않는다)', () => {
    for (const spin of [0, 1, Math.PI]) {
      const o = turnedOrigin({ x: 5, z: -3, yaw: 0.7 }, spin, 0.21);
      expect(o.x + Math.sin(0.7 + spin) * 0.21).toBeCloseTo(5 + Math.sin(0.7) * 0.21, 9);
      expect(o.z + Math.cos(0.7 + spin) * 0.21).toBeCloseTo(-3 + Math.cos(0.7) * 0.21, 9);
    }
  });

  it('타이틀 · 차고 · 글만 읽는 화면에는 앞줄의 상대 차를 세우지 않고, 글만 읽는 화면은 배경을 다 흐린다', () => {
    for (const screen of READING) {
      expect(stageShowsRivals(screen, 'canyon'), screen).toBe(false);
      expect(TRACK_SHOTS['canyon']![screen]!.blur, screen).toBe(1);
    }
    for (const screen of ['title', 'garage'] as const) expect(stageShowsRivals(screen, 'canyon'), screen).toBe(false);
    for (const screen of ['main', 'setup'] as const) expect(stageShowsRivals(screen, 'canyon'), screen).toBe(true);
    for (const screen of ['title', 'main'] as const) expect(TRACK_SHOTS['canyon']![screen]!.blur, screen).toBe(0);
    // 차고는 차가 주인공이다: 절벽은 알아볼 만큼만 부드럽게.
    expect(TRACK_SHOTS['canyon']!.garage!.blur).toBeGreaterThan(0.2);
    expect(TRACK_SHOTS['canyon']!.garage!.blur).toBeLessThan(0.5);
  });

  // 「낮음」에는 배경 흐림이 없다: 같은 구도를 쓰면 출발 게이트의 전광판이 기록 숫자 바로 뒤에 또렷하게 선다.
  it('배경을 흐릴 수 없으면(품질 「낮음」) 글만 읽는 화면은 뒤가 노면뿐인 공통 구도로 — 나머지 화면은 그대로', () => {
    for (const id of ['canyon', 'alpine']) {
      const stage = new MenuStage('records');
      stage.setTrack(id);
      stage.setSoft(false);
      const plain = new MenuStage('records');
      expect({ ...stage.update(1 / 60, 16 / 9) }, id).toEqual({ ...plain.update(1 / 60, 16 / 9) });
      for (const screen of READING) expect(shotFor(screen, 1920, 1080, id, false), `${id} ${screen}`).toBe(MENU_SHOTS[screen]);
      for (const screen of ['title', 'main', 'garage', 'setup'] as const) expect(shotFor(screen, 1920, 1080, id, false), `${id} ${screen}`).toBe(shotFor(screen, 1920, 1080, id));
    }
  });

  it('랭킹: 판이 넓게 덮는 좁은 창에서는 차를 판 끝 오른쪽으로 민다', () => {
    const car = stageCar(CARS[0]!);
    for (const [w, hh] of [[1280, 720], [1024, 768]] as const) {
      const shot = shotFor('leaderboard', w, hh, 'canyon');
      expect(shot.azimuth).toBe(TRACK_SHOTS['canyon']!.leaderboard!.azimuth);
      expect(screenBox(solveShot(shot, car, w / hh, room, 0, newStagePose()), car, w / hh).x0).toBeGreaterThan(boardEdge(w, hh));
    }
  });
});
