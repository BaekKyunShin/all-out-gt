import { describe, expect, it } from 'vitest';
import { DEG } from '../core/math';
import { CARS } from '../data/cars';
import { ALPINE_CIRCUIT } from '../data/tracks/alpine';
import { newPose } from '../render/camera/cinematic';
import { alpineSite } from '../render/track/scenery/alpine/site';
import { gridSlots } from '../sim/race/session';
import { buildTrack } from '../sim/track/track';
import { MENU_SHOTS, MenuStage, STAGE, STAGE_SCREENS, TRACK_SHOTS, boardEdge, openSide, screenBox, shotFor, skyline, solveShot, stageRivalsAfter, stageShowsRivals, stageCar, stageToWorld, newStagePose, type StageScreen } from './menuStage';

const ASPECTS = [16 / 9, 21 / 9, 4 / 3];
/** 산을 담는 화면(차고는 차를 고르는 화면이라, 레이스 설정은 원래 산을 바라보는 구도라 그대로다). */
const SCREENS = ['title', 'main', 'records', 'settings', 'credits', 'leaderboard'] as const;

describe('알프스를 골랐을 때의 메뉴 배경', () => {
  const track = buildTrack(ALPINE_CIRCUIT.layout);
  const { startS } = ALPINE_CIRCUIT;
  // 메뉴 배경은 늘 여덟 대가 선 그리드이고 내 차는 오른쪽 줄 뒤쪽이다(Game.startRace).
  const slot = gridSlots(8, startS, track.length)[4]!;
  const i = Math.round(slot.s / track.spacing) % track.count;
  const room = openSide(slot.lateral, track.wallLeft[i]!, track.wallRight[i]!);
  const at = { x: track.px[i]! + track.lx[i]! * slot.lateral, y: track.py[i]!, z: track.pz[i]! + track.lz[i]! * slot.lateral, yaw: Math.atan2(track.tx[i]!, track.tz[i]!) };
  const { pit } = alpineSite(track, startS);
  /** 월드 점의 화면 자리(왼쪽 위 0,0). */
  const seen = (screen: StageScreen, x: number, y: number, z: number, w = 1920, h = 1080): { x: number; y: number } => {
    const car = stageCar(CARS[0]!);
    const cam = stageToWorld(solveShot(shotFor(screen, w, h, 'alpine'), car, w / h, room, 0, newStagePose()), car, at, newPose());
    const f = [cam.look.x - cam.position.x, cam.look.y - cam.position.y, cam.look.z - cam.position.z];
    const n = Math.hypot(...f);
    const [fx, fy, fz] = f.map((v) => v / n) as [number, number, number];
    const flat = Math.hypot(fx, fz);
    const d = [x - cam.position.x, y - cam.position.y, z - cam.position.z] as const;
    const depth = d[0] * fx + d[1] * fy + d[2] * fz;
    expect(depth).toBeGreaterThan(0);
    const tan = Math.tan((cam.fov * DEG) / 2);
    return { x: 0.5 + (0.5 * (d[0] * -fz + d[2] * fx)) / flat / depth / tan / (w / h), y: 0.5 - (0.5 * (d[0] * -fx * fy + d[1] * flat * flat + d[2] * -fz * fy)) / flat / depth / tan };
  };

  it('트랙마다 다른 구도는 그 트랙에서만: 다른 트랙과 여기 없는 화면(차고·레이스 설정)은 원래 구도 그대로', () => {
    for (const screen of STAGE_SCREENS) {
      expect(shotFor(screen, 1920, 1080), screen).toBe(MENU_SHOTS[screen]);
      expect(shotFor(screen, 1920, 1080, 'coast'), screen).toBe(MENU_SHOTS[screen]);
      expect(shotFor(screen, 1920, 1080, 'alpine') === MENU_SHOTS[screen], screen).toBe(!(SCREENS as readonly string[]).includes(screen));
    }
  });

  it('차 12종 × 화면비 3종: 차가 구도 영역 안에 있고, 영역은 UI 자리(왼쪽 40%)와 화면 가장자리를 피한다', () => {
    for (const screen of SCREENS) {
      const f = TRACK_SHOTS['alpine']![screen]!.frame;
      expect(f.x0, screen).toBeGreaterThanOrEqual(STAGE.uiLeft);
      expect(f.x1).toBeLessThanOrEqual(1 - STAGE.edge);
      expect(f.y1).toBeLessThanOrEqual(1 - STAGE.edge);
      for (const spec of CARS)
        for (const aspect of ASPECTS) {
          const car = stageCar(spec);
          const box = screenBox(solveShot(TRACK_SHOTS['alpine']![screen]!, car, aspect, room, 0, newStagePose()), car, aspect);
          expect(box.x0 >= f.x0 - 2e-3 && box.x1 <= f.x1 + 2e-3 && box.y0 >= f.y0 - 2e-3 && box.y1 <= f.y1 + 2e-3, `${screen} ${spec.id} ${aspect}`).toBe(true);
        }
    }
    // 메인은 오른쪽 아래 「다음 레이스」 카드 자리를 비운다(카드 위끝은 1920×1080에서 화면 높이의 67%, 1280×720에서 60%).
    expect(TRACK_SHOTS['alpine']!.main!.frame.y1).toBeLessThan(0.6);
  });

  it('피트 건물 끝이 화면 가운데보다 오른쪽이라 그 왼쪽이 산으로 트이고, 지평선은 화면 아래쪽이라 산이 화면 위 절반을 채운다', () => {
    const car = stageCar(CARS[0]!);
    // 건물 앞쪽(출발선 쪽) 모서리 중 트랙에 가까운 지붕 끝
    const [s, c] = [Math.sin(pit.yaw), Math.cos(pit.yaw)];
    const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ x: pit.x + (c * a * pit.w) / 2 + (s * b * pit.d) / 2, z: pit.z + (-s * a * pit.w) / 2 + (c * b * pit.d) / 2 })));
    const ahead = corners.filter((p) => (p.x - pit.x) * track.tx[i]! + (p.z - pit.z) * track.tz[i]! > 0);
    expect(ahead).toHaveLength(2);
    for (const screen of SCREENS) {
      const left = Math.min(...ahead.map((p) => seen(screen, p.x, pit.y + pit.h, p.z).x));
      expect(left, screen).toBeGreaterThan(0.5);
      expect(skyline(solveShot(TRACK_SHOTS['alpine']![screen]!, car, 16 / 9, room, 0, newStagePose()), car), screen).toBeGreaterThan(0.48);
      // 베터호른 앞벽 가운데(트인 곳의 산)가 화면 안, 가림막이 거의 걷힌 곳에 있다.
      const wall = seen(screen, 4300, 900, 700);
      expect(wall.x, screen).toBeGreaterThan(0.2);
      expect(wall.x, screen).toBeLessThan(left);
      expect(wall.y, screen).toBeGreaterThan(0);
    }
  });

  it('산을 담는 구도에서는 앞줄의 상대 차를 세우지 않는다(로고와 글자 뒤에 걸린다) — 레이스 설정·차고와 다른 트랙은 그대로', () => {
    for (const screen of STAGE_SCREENS) {
      expect(stageShowsRivals(screen, 'alpine'), screen).toBe(!(SCREENS as readonly string[]).includes(screen));
      expect(stageShowsRivals(screen, 'coast'), screen).toBe(screen !== 'leaderboard');
    }
    expect(stageRivalsAfter('main', true, 'alpine')).toBe(false);
    expect(stageRivalsAfter('setup', false, 'alpine')).toBe(true);
    expect(stageRivalsAfter('quality', false, 'alpine')).toBe(false);
    expect(stageShowsRivals('friends', 'alpine')).toBe(false);
  });

  it('글만 읽는 화면은 배경을 다 흐리고, 타이틀·메인은 산이 또렷하다', () => {
    for (const screen of ['records', 'settings', 'credits', 'leaderboard'] as const) expect(TRACK_SHOTS['alpine']![screen]!.blur, screen).toBe(1);
    for (const screen of ['title', 'main'] as const) expect(TRACK_SHOTS['alpine']![screen]!.blur, screen).toBe(0);
  });

  it('랭킹: 판이 넓게 덮는 좁은 창에서는 알프스에서도 차를 판 끝 오른쪽으로 민다', () => {
    const car = stageCar(CARS[0]!);
    for (const [w, h] of [[1280, 720], [1024, 768]] as const) {
      const shot = shotFor('leaderboard', w, h, 'alpine');
      expect(shot.azimuth).toBe(TRACK_SHOTS['alpine']!.leaderboard!.azimuth);
      expect(screenBox(solveShot(shot, car, w / h, room, 0, newStagePose()), car, w / h).x0).toBeGreaterThan(boardEdge(w, h));
      // 다른 트랙의 랭킹 구도로 되돌아온다(고쳐 쓰는 같은 객체라 섞이지 않게)
      expect(shotFor('leaderboard', w, h, 'coast').azimuth).toBe(MENU_SHOTS.leaderboard.azimuth);
    }
  });

  it('트랙을 바꾸면(setTrack) 다음 프레임부터 그 트랙의 구도다', () => {
    const stage = new MenuStage('title');
    stage.setRoom(room);
    stage.setCar(stageCar(CARS[0]!), true);
    const coast = { ...stage.update(0, 16 / 9) };
    stage.setTrack('alpine');
    const alpine = { ...stage.update(0, 16 / 9) };
    expect(coast.azimuth / DEG).toBeCloseTo(MENU_SHOTS.title.azimuth, 3);
    expect(alpine.azimuth / DEG).toBeCloseTo(TRACK_SHOTS['alpine']!.title!.azimuth, 3);
    expect(stage.moving).toBe(false);
    stage.setTrack('city');
    expect({ ...stage.update(0, 16 / 9) }.azimuth).toBeCloseTo(coast.azimuth, 6);
  });
});
