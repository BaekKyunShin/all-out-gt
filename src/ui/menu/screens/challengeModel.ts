import { CARS } from '../../../data/cars';
import { SURFACES, SURFACE_RECORD_LABEL, surfaceOf, type Surface } from '../../../data/challenge';
import type { Weather } from '../../../data/conditions';
import type { ChallengeSlot, GhostStore } from '../../../save/ghostStore';
import { SIM_VERSION } from '../../../sim/version';
import type { AssistLevel } from '../../../sim/vehicle/assistLevels';
import type { CarSpec } from '../../../sim/vehicle/types';
import { SURFACE_NAME } from '../../copy';
import { formatLapTime } from '../../hud/format';
import { ASSIST_CHOICES } from '../model';
import type { RivalView } from '../types';

/**
 * 기록 도전 화면의 순수 뷰모델: 설정 화면의 목표 줄·노면 줄, 기록 화면의 「기록 도전」 줄. DOM을 모른다.
 * 낱말은 설계 문서 2절(「기록 도전」 「최고 기록」 「반투명한 차」) — 화면에 '타임 트라이얼'·'고스트'·물리 버전 숫자를 쓰지 않는다.
 */

/** 지금 고른 것 중 목표 기록과 견주는 것: 차·주행 보조 단계. */
export interface ChallengeSelection {
  carId: string;
  assists: AssistLevel;
}

/** 목표 줄의 맥락 한 줄. 화면은 글을 견주지 않고 이 칸들로 모양(작게·이름만 줄이기)을 정한다. */
export interface TargetNote {
  /** 온전한 글(마우스를 올리면 보이는 글·읽어 주는 글). */
  text: string;
  /**
   * 다른 차로 세운 기록. 차 이름은 넘치면 이것만 줄이고 나머지는 늘 남긴다.
   * - 차만 다름(sep 없음): 한 줄 「이름 + 뒷말」(rest = 「로 세운 기록」). name + rest = text.
   * - 보조도 다름(sep 있음): 두 줄 — 첫 줄 「이름 + sep」(「Mercedes-AMG GT Black Series ·」), 둘째 줄 rest
   *   (「주행 보조 ‘끔’으로 세운 기록」 — 「·」로 시작하지 않는다). name + sep + ' ' + rest = text.
   */
  car?: { name: string; sep?: string; rest: string };
  /** 플레이에 영향이 없는 맥락(「업데이트 전 기록」) — 작게. */
  minor?: true;
  /** 상대 줄(1-c): 닉네임(화면은 흰 글자로 도드라지게) + 그 기록의 차 짧은 이름(받은 뒤에 안다 — 다른 맥락처럼 흐리게). text = 「닉네임 · 차」. */
  who?: { name: string; car?: string };
  /** 경고 한 줄(상대 기록을 못 받음 — 주의 글자, 칸보다 길면 줄을 바꾼다). */
  warn?: true;
}

export interface ChallengeTarget {
  /** 「목표 1:32.410」, 기록이 없으면 첫 기록이 된다는 한 줄. 받는 중(pending)이면 없다(시각 자리는 빈 막대). */
  goal?: string;
  /** 목표 시각만(「1:32.410」 — 화면이 숫자 글꼴로 따로 찍는다). 기록이 없으면 없음. */
  time?: string;
  /** 목표 시각을 받는 중(화면은 시각 자리에 빈 막대). */
  pending?: true;
  /** 남의 기록(상대) — 화면은 목표 시각을 흰색으로 쓴다(보라는 내 최고 기록 · 신기록 전용). */
  theirs?: true;
  /** 그 기록의 맥락(차·보조 한 줄 → 업데이트 순서). 지금 고른 것과 같으면 빈 배열. */
  notes: TargetNote[];
}

const EMPTY_GOAL = '이번 주행이 첫 기록이 됩니다';

/** 받침 있는 한글 음절의 받침 번호(없으면 0, ㄹ = 8). 한글 음절이 아니면 undefined. */
function jongseong(ch: string): number | undefined {
  const code = ch.codePointAt(0)!;
  if (code < 0xac00 || code > 0xd7a3) return undefined;
  return (code - 0xac00) % 28;
}

const RIEUL = 8;

/** 「으로」를 붙이는가: 한글 받침, 숫자·라틴 글자는 읽는 소리의 끝으로 정한다. */
function takesEuro(word: string): boolean {
  const s = word.trimEnd();
  const last = s.slice(-1);
  if (!last) return false;
  const jong = jongseong(last);
  if (jong !== undefined) return jong !== 0 && jong !== RIEUL;
  // 숫자: 0(십·백·천 — 받침), 3(삼), 6(육)만 받침이 남는다(1 일·7 칠·8 팔은 ㄹ).
  if (/\d/.test(last)) return '036'.includes(last);
  if (/[A-Za-z]/.test(last)) {
    const token = /[A-Za-z]+$/.exec(s)![0];
    // 대문자 머리글자는 글자 이름으로 읽는다: 엠·엔만 받침이 남는다(엘·알은 ㄹ).
    if (token === token.toUpperCase()) return last === 'M' || last === 'N';
    // 소문자 낱말: n·m(·ng)으로 끝나면 받침(머스탱·에디션), 그 밖은 모음으로 끝나게 읽는다(스포츠·시리즈).
    return /(?:m|n|ng)$/i.test(token);
  }
  return false;
}

/** 이름 뒤에 「로/으로」를 붙인다(「Porsche 911 GT3 RS로」, 「끔으로」). */
export function withRo(word: string): string {
  return `${word}${takesEuro(word) ? '으로' : '로'}`;
}

/** 이름을 ‘’로 묶고 「로/으로」를 붙인다 — 조사는 묶기 전 이름의 끝소리로(「‘끔’으로」, 「‘드리프트만’으로」). */
function quotedRo(word: string): string {
  return `‘${word}’${takesEuro(word) ? '으로' : '로'}`;
}

/** 차 표시 이름(브랜드 + 모델). 지금은 없는 차면 id. */
function carName(carId: string, cars: readonly CarSpec[]): string {
  const car = cars.find((c) => c.id === carId);
  return car ? `${car.brand} ${car.model}` : carId;
}

/** 차 짧은 이름(좁은 칸용, 「Ferrari 812」). 지금은 없는 차면 id. */
function carShortName(carId: string, cars: readonly CarSpec[]): string {
  return cars.find((c) => c.id === carId)?.shortName ?? carId;
}

/** 주행 보조 단계 이름: 설정 화면의 고르기 칸과 같은 이름(「모두 켬」 「드리프트만」 「끔」). */
function assistName(level: AssistLevel): string {
  return ASSIST_CHOICES.find((c) => c.value === level)?.label ?? String(level);
}

/**
 * 설정 화면의 목표 줄: 이 칸(트랙 × 노면)의 최고 기록 + 지금 고른 것과 다른 점.
 * 다른 차로 세운 기록이어도 겨룬다(칸은 차를 나누지 않는다) — 그래서 무엇으로 세운 기록인지 알려 준다.
 * 차·보조가 둘 다 다르면 한 맥락으로 합치고 「세운 기록」은 한 번만(「Porsche 911 GT3 RS · 주행 보조 ‘드리프트만’으로 세운 기록」 —
 * 조사는 마지막 낱말의 끝소리로). 화면은 그것을 나눔표 뒤에서 두 줄로 놓는다(긴 차 이름도 다 보이게). 「업데이트 전 기록」은 따로 작게.
 */
export function challengeTarget(slot: ChallengeSlot | undefined, sel: ChallengeSelection, cars: readonly CarSpec[] = CARS): ChallengeTarget {
  const best = slot?.best;
  if (!best) return { goal: EMPTY_GOAL, notes: [] };
  const time = formatLapTime(best.lapMs);
  const notes: TargetNote[] = [];
  const name = best.carId !== sel.carId ? carName(best.carId, cars) : undefined;
  // 단계 이름(「드리프트만」 「끔」)이 문장에 섞이면 이름으로 읽히지 않는다 — ‘’로 묶는다.
  const assist = best.assists !== sel.assists ? `주행 보조 ${quotedRo(assistName(best.assists))} 세운 기록` : undefined;
  if (name !== undefined && assist) {
    const sep = ' ·';
    notes.push({ text: `${name}${sep} ${assist}`, car: { name, sep, rest: assist } });
  } else if (name !== undefined) {
    const rest = `${withRo(name).slice(name.length)} 세운 기록`;
    notes.push({ text: name + rest, car: { name, rest } });
  } else if (assist) notes.push({ text: assist });
  if (best.sim !== SIM_VERSION) notes.push({ text: '업데이트 전 기록', minor: true });
  return { goal: `목표 ${time}`, time, notes };
}

/** 상대 기록을 못 받았을 때 목표 줄 아래 한 줄: 겨룰 내 최고 기록이 있을 때 · 없을 때(첫 기록이거나 아직 모른다). */
export const RIVAL_FAILED = {
  mine: '상대 기록을 불러오지 못해 내 최고 기록과 겨룹니다',
  none: '상대 기록을 불러오지 못했습니다',
} as const;

/** 이 설정의 코스(트랙 × 노면)를 고른 상대만 — 다른 코스를 고른 상대는 이 설정의 목표가 아니다. */
export function rivalOn(view: RivalView | undefined, trackId: string, surface: Surface): RivalView | undefined {
  return view && view.choice.trackId === trackId && view.choice.surface === surface ? view : undefined;
}

/**
 * 상대(랭킹에서 고른 남의 기록 — 1-c 설계 2-3)와 겨루는 목표 줄. 맥락 한 줄은 「닉네임 · 차의 짧은 이름」(랭킹 줄과 같은 이름 — 차는 받은 뒤에 안다).
 * 받는 중(되살리는 중 포함)에는 시각 자리를 빈 막대로 둔다(pending — 고른 랭킹 줄의 시각을 알아도 그사이 더 빨라졌을 수 있다). 준비되면 받은 기록의 시각
 * (theirs — 흰색). 못 받았으면 undefined: 내 최고 기록과 겨룬다(rivalFailedTarget).
 */
export function rivalTarget(view: RivalView, cars: readonly CarSpec[] = CARS): ChallengeTarget | undefined {
  if (view.state === 'failed') return undefined;
  const car = view.carId === undefined ? undefined : carShortName(view.carId, cars);
  const who: TargetNote = car === undefined ? { text: view.name, who: { name: view.name } } : { text: `${view.name} · ${car}`, who: { name: view.name, car } };
  if (view.state === 'loading' || view.lapMs === undefined) return { pending: true, notes: [who] };
  const time = formatLapTime(view.lapMs);
  return { goal: `목표 ${time}`, time, theirs: true, notes: [who] };
}

/**
 * 상대 기록을 못 받은 목표 줄: 대신 겨룰 내 목표(mine — 시각 또는 첫 기록 한 줄)는 그대로 두고, 맥락 줄 자리를 경고 한 줄로 바꾼다
 * (내 기록의 맥락은 뺀다 — 줄이 늘어 위 줄들이 튀지 않게, UI/UX 검토). 겨룰 내 최고 기록이 있으면 그것과 겨룬다고, 없으면 못 불러왔다는 것만.
 * mine이 없으면(「내 기록」을 받는 중이거나 모른다) 시각 자리는 빈 막대.
 */
export function rivalFailedTarget(mine: ChallengeTarget | undefined): ChallengeTarget {
  const warn: TargetNote = { text: mine?.time === undefined ? RIVAL_FAILED.none : RIVAL_FAILED.mine, warn: true };
  return mine ? { ...mine, notes: [warn] } : { pending: true, notes: [warn] };
}

/** 날씨 줄 옆 한 문장: 어느 노면 기록에 도전하는지. 안개는 맑은 날과 같은 칸(마른 노면)이라 그것까지 한 문장에. */
export function surfaceLine(weather: Weather): string {
  const label = SURFACE_RECORD_LABEL[surfaceOf(weather)];
  return weather === 'fog' ? `안개 속에서도 ${label}에 도전합니다` : `${label}에 도전합니다`;
}


export interface ChallengeCell {
  k: string;
  /** 최고 기록 시각. 없으면 「--:--.---」. */
  v: string;
  /** 그 기록을 낸 차(짧은 이름 — 세 칸이 한 줄에 서서 칸이 좁다. 모델 이름은 「812 Competi…」처럼 잘려 알아보기 어려웠다). */
  car?: string;
  /** 기록이 없다(흐리게 찍는다). */
  empty?: true;
}

/** 기록 화면의 「기록 도전」 줄: 그 트랙의 노면 세 칸(마른·젖은·눈 덮인). */
export function challengeCells(store: Pick<GhostStore, 'slot'>, trackId: string, cars: readonly CarSpec[] = CARS): ChallengeCell[] {
  return SURFACES.map((surface) => {
    const best = store.slot(trackId, surface)?.best;
    const k = SURFACE_NAME[surface];
    if (!best) return { k, v: formatLapTime(undefined), empty: true };
    return { k, v: formatLapTime(best.lapMs), car: carShortName(best.carId, cars) };
  });
}
