import { Object3D, Scene, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CARS } from '../data/cars';
import { TRACKS } from '../data/tracks';
import type { CarTemplate } from '../render/car/modelCar';
import { rivalPace } from '../sim/ai/driver';
import { buildRacingLine, RIVAL_LINE, type RacingLine } from '../sim/ai/racingLine';
import { buildTrack, type Track } from '../sim/track/track';
import type { RivalEntry } from './lineup';
import { Rivals } from './Rivals';

/** 차종 원본 받기를 시험에서 끝낸다(진짜로 받지 않는다). */
const pending: { resolve: (t: CarTemplate) => void; reject: (e: unknown) => void }[] = [];
vi.mock('../render/car/modelCar', async (orig) => ({
  ...(await orig<typeof import('../render/car/modelCar')>()),
  loadCarTemplate: () => new Promise<CarTemplate>((resolve, reject) => pending.push({ resolve, reject })),
  carTemplateNow: ({ id }: { id: string }) => arrived.get(id),
  createAiCar: ({ id }: CarTemplate) => ({ root: Object.assign(new Object3D(), { name: `real:${id}` }), dispose: () => undefined }),
}));
/** 다른 쪽(대기실)이 이미 받은 원본. */
const arrived = new Map<string, CarTemplate>();

const entry = (i: number): RivalEntry => ({ spec: CARS[i]! }) as RivalEntry;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('Rivals.loadingTemplates — 받는 중인 차종 원본 수(메뉴 성능 표본은 이때 재지 않는다)', () => {
  it('받기 시작하면 늘고, 받거나 실패하면 준다', async () => {
    const rivals = new Rivals(new Scene(), {} as Track, {} as RacingLine);
    expect(rivals.loadingTemplates).toBe(0);
    const done = rivals.prepare([entry(0), entry(1)]);
    await flush();
    expect(rivals.loadingTemplates).toBe(1);
    pending.shift()!.resolve({} as CarTemplate);
    await flush();
    expect(rivals.loadingTemplates).toBe(1);
    pending.shift()!.reject(new Error('망 오류'));
    await done;
    expect(rivals.loadingTemplates).toBe(0);
  });
});

describe('Rivals.spawn — 차례를 기다리는 사이 치운 차', () => {
  it('더 쓰지 않는 차종은 받지 않는다: 초대 링크로 방에 들어온 사람이 혼자 하는 그리드까지 받지 않게', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const track = buildTrack(TRACKS[0]!.layout), rivals = new Rivals(new Scene(), track, buildRacingLine(track, RIVAL_LINE));
    let open!: () => void;
    rivals.loads.hold(new Promise<void>((done) => (open = done)), 60_000);
    const slots = [0, 1].map((i) => ({ s: 20 * i, lateral: 0 }));
    rivals.spawn([entry(0), entry(1)], slots, 1, 1);
    rivals.spawn([entry(1)], slots, 1, 1);
    open();
    await flush();
    expect(pending, '남은 차 한 대만').toHaveLength(1);
    expect(rivals.loadingTemplates).toBe(1);
    pending.shift()!.reject(new Error('망 오류'));
    await flush();
    expect([rivals.loadingTemplates, warn.mock.calls.length]).toEqual([0, 1]);
    warn.mockRestore();
  });
});

describe('Rivals.updateViews — 가까운 버전으로 그릴 차', () => {
  it('친구 방의 단단한 친구 차와 합쳐서 가까운 순으로 고르고, 숨은(반투명해진) 차는 세지 않는다', () => {
    const rivals = new Rivals(new Scene(), {} as Track, {} as RacingLine, { enter: 30, exit: 38, max: 2, margin: 0 });
    const car = (x: number) => {
      const root = new Object3D(), model = { root, near: false, setNear: (on: boolean) => void (model.near = on) };
      root.position.x = x;
      return { view: { model, update: () => undefined } };
    };
    const ai = [car(10), car(20)], friends = [car(5), car(15)];
    rivals.list.push(...(ai as never[]));
    const near = (): boolean[] => [...ai, ...friends].map((c) => c.view.model.near);
    rivals.updateViews(1, 0, new Vector3(), friends as never);
    expect(near()).toEqual([true, false, true, false]);
    friends[0]!.view.model.root.visible = false;
    rivals.updateViews(1, 0, new Vector3(), friends as never);
    expect(near()).toEqual([true, false, false, true]);
    // 혼자 하는 그리드에서는 숨긴 차도 센다: 다시 나타나는 화면에서 바로 가까운 버전이다
    ai[0]!.view.model.root.visible = false;
    rivals.updateViews(1, 0, new Vector3());
    expect([ai[0], ai[1]].map((c) => c!.view.model.near)).toEqual([true, true]);
  });
});

describe('Rivals.spawn — 다른 쪽이 이미 받은 차종', () => {
  it('바로 실사 모델로 세우고 다시 받지 않는다: 대기실에 서 있던 AI 차가 출발하는 순간 직접 만든 차로 바뀌지 않게', () => {
    const track = buildTrack(TRACKS[0]!.layout), rivals = new Rivals(new Scene(), track, buildRacingLine(track, RIVAL_LINE));
    const { id } = CARS[3]!;
    arrived.set(id, { id } as CarTemplate);
    rivals.spawn([entry(3)], [{ s: 20, lateral: 0 }], 1, 1);
    expect(rivals.list[0]!.view.model.root.name).toBe(`real:${id}`);
    expect([rivals.loadingTemplates, pending.length]).toEqual([0, 0]);
  });
});

// 사용자 피드백(2026-12-05) "상대 차 난이도가 다소 높다" → 0.90~0.99에서 0.82~0.92로 낮춘다.
describe('rivalPace — 상대 실력(목표 속도 배수)', () => {
  it('한계 속도의 82~92% 사이에서 고른다', () => {
    expect(rivalPace(0)).toBeCloseTo(0.82, 6);
    expect(rivalPace(0.999999)).toBeCloseTo(0.92, 4);
    expect(rivalPace(0.999999)).toBeLessThan(0.92);
  });
});
