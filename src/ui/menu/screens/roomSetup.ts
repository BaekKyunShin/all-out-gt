import type { RoomConfig } from '../../../online/room/protocol';
import { trackById } from '../../../data/tracks';
import type { CarClass } from '../../../sim/vehicle/types';
import { h } from '../../kit/dom';
import { button, segmented } from '../../kit/parts';
import type { Prompt } from '../../kit/promptBar';
import { classCapOf, classesUpTo } from '../../online/classLimit';
import { sceneOf, setupDeskOf, type Scene } from '../../online/setupDesk';
import type { ScreenRender } from '../types';
import { MOVE_V, isSelectKey, painter } from './common';
import { CAP_CHOICES, ROOM_LAP_CHOICES, TOUCH_CHOICES, capSays, distanceCell, selectableTracks, trackFacts } from './setupModel';
import { asideCell, effectLine, numberPick, setupFrame, timePick, trackPick, weatherPick } from './setupParts';

/**
 * 친구 방의 레이스 설정(방장만 연다 — 설계 2-2, 모습과 문구는 사용자가 확정한 시안 lab/roomSetup.html): 레이스 설정의 틀 · 줄 그대로이고
 * 다른 것은 넷이다 — 랩은 1~5 · 「상대 차」 대신 「차 등급」과 「친구 차」 · 내 차 줄과 최고 랩이 없다(차는 대기실의 「차 바꾸기」) · 버튼은 「대기실로」.
 * 고르는 대로 모두에게 적용되어 취소가 없다: Enter도 Esc도 대기실로 간다. 바꾸러 온 것이라 처음 포커스는 버튼이 아니라 맨 윗줄(트랙)이다.
 * 값은 SetupDesk의 것이다(저장된 마지막 설정은 건드리지 않는다). 배경은 메뉴가 그것을 따라 바꾸고, 여기 있을 수 없게 되면(방장이 바뀜 · 방이 끝남) 메뉴가 옮긴다.
 */
export const roomSetup: ScreenRender = (ctx, root) => {
  const desk = setupDeskOf(ctx.on.online!.room!);
  const pick = (change: Partial<RoomConfig>): void => desk.pick(change);
  const { config } = desk, now = sceneOf(config!);

  const { body, rows, addRow, addRule, drawTrack } = setupFrame(root, '레이스 설정');
  const track = trackPick(addRow('트랙'), selectableTracks(), now.trackId, (trackId) => pick({ trackId }));
  const time = timePick(addRow('시간대'), now.timeOfDay, (timeOfDay) => pick({ timeOfDay }));
  const weatherRow = addRow('날씨');
  const weather = weatherPick(weatherRow, now.weather, (v) => pick({ weather: v }));
  const effect = effectLine(weatherRow);
  const lapRow = addRow('랩 수');
  const laps = numberPick(lapRow, { label: '랩 수', unit: '랩', choices: ROOM_LAP_CHOICES, value: config!.laps, onChange: (v) => pick({ laps: v }), cls: 'mn-setup__laps5' });
  const distance = asideCell(lapRow);
  const capRow = addRow('차 등급');
  const cap = segmented(capRow, {
    label: '차 등급',
    cls: 'mn-setup__class',
    choices: CAP_CHOICES,
    value: classCapOf(config!.classes),
    onChange: (v) => pick({ classes: classesUpTo(v) }),
  });
  const says = h('div', 'mn-setup__surface', capRow);
  says.setAttribute('aria-live', 'polite');
  const touch = segmented(addRow('친구 차'), { label: '친구 차', cls: 'mn-setup__class', choices: TOUCH_CHOICES, value: config!.bump, onChange: (v) => pick({ bump: v }) });
  addRule();
  const actions = h('div', 'mn-setup__actions k-enter', h('div', 'mn-setup__foot', body));
  const go = button(actions, '대기실로', () => ctx.back(), 'go');

  // 값마다 따로 그린다: 읽어 주는 줄(접지력 · 등급)이 제 값이 바뀔 때만 읽히게
  const drawCard = painter((id: string) => {
    track.set(id);
    drawTrack(trackById(id)!);
  });
  const drawSky = painter(({ timeOfDay, weather: w }: Pick<Scene, 'timeOfDay' | 'weather'>) => {
    time.set(timeOfDay);
    weather.set(w);
    effect(w, timeOfDay);
  });
  const drawLaps = painter(({ n, id }: { n: number; id: string }) => {
    laps.set(n);
    distance(distanceCell(n, trackFacts(trackById(id)!).lengthKm));
  });
  const drawCap = painter((c: CarClass | null) => {
    cap.set(c);
    says.textContent = capSays(c);
  });
  const draw = (): void => {
    if (!desk.config) return;
    const { trackId, timeOfDay, weather: w } = sceneOf(desk.config);
    drawCard(trackId);
    drawSky({ timeOfDay, weather: w });
    drawLaps({ n: desk.config.laps, id: trackId });
    drawCap(classCapOf(desk.config.classes));
    touch.set(desk.config.bump);
  };
  draw();
  const stop = desk.watch(draw);

  const prompts = (onRow = rows.contains(ctx.focus.current)): Prompt[] => [
    MOVE_V,
    ...(onRow ? [{ keys: ['←', '→'], label: '값 바꾸기' }] : []),
    { keys: ['Enter', 'Esc'], label: '대기실로', action: () => ctx.back() },
  ];
  root.addEventListener('focusin', () => queueMicrotask(() => root.isConnected && ctx.setPrompts(prompts())));

  return {
    prompts: prompts(true),
    focus: track.options.find((o) => o.classList.contains('is-selected')) ?? go,
    onKey(e) {
      if (!isSelectKey(e)) return false;
      if (!e.repeat) ctx.back();
      return true;
    },
    dispose() {
      stop();
      desk.flush();
    },
  };
};
