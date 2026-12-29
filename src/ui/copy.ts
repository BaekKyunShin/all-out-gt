import type { Surface } from '../data/challenge';

/**
 * 여러 화면(HUD·메뉴)이 같이 쓰는 화면 문구. 같은 행동·상태는 어디서나 같은 말이라(설계 docs/plans/2026-12-05-time-trial-design.md 2절)
 * 글을 한 곳에 둔다. 상수만 둔다 — 순수 뷰모델이 이것 때문에 화면 부품 모듈(CSS·DOM)을 가져오지 않게.
 */

/**
 * 그래픽 가속이 꺼진 PC(CPU로 그린다 — src/app/graphics.ts)에서 시작하기 전의 안내. 랜딩의 창(site/main.ts)과 게임의 로딩 화면(src/main.ts)이 같은 말을 쓴다.
 * 잰 값: 불러오는 데 1분 가까이, 달리면 1초에 한 장도 못 그린다.
 */
export const SOFTWARE_NOTICE = {
  title: '그래픽 가속이 꺼져 있습니다',
  lines: ['이대로 열면 화면이 거의 움직이지 않습니다', '브라우저 설정에서 ‘가속’을 검색해 켜고 브라우저를 다시 시작해 주세요'],
  act: '그래도 열기',
} as const;

/** 다시 하는 행동(주행 중 조작 안내·일시정지 키 판). */
export const RETRY_LABEL = '다시 시작';

/** 조작 안내의 F 이름(메뉴 조작 안내 줄 · 레이스 조작 안내): 켜져 있으면 누르면 꺼진다는 것까지 말한다. */
export const FULLSCREEN_LABEL = { off: '전체 화면', on: '전체 화면 끄기' } as const;

/** 반투명한 차 이름표의 기본 글자(내 최고 기록과 겨룰 때 — 상대 판이면 닉네임, Hud.setOpponentName). 안내 카드 첫 줄과 같은 낱말. */
export const MY_BEST_LABEL = '내 최고 기록';

/**
 * 기록 도전 출발 전 신호등을 1초 넘게 붙잡을 때 그 자리의 한 줄(HUD HoldNote — Hud.setHoldNote): 무엇을 기다리는지.
 * mine = 내 기록(「내 기록」 받기 · 내 최고 기록의 반투명한 차 되살리기), rival = 상대 기록(랭킹에서 고른 남의 기록을 받거나 되살리는 중 — 1-c).
 */
export const HOLD_NOTE = { mine: '내 기록을 불러오는 중', rival: '상대 기록을 불러오는 중' } as const;
export type HoldNoteKind = keyof typeof HOLD_NOTE;

/** 기록 도전 첫 판(견줄 기록 없음): 타워 머리 줄 오른쪽 메모. */
export const FIRST_RUN_NOTE = '첫 기록';

/** 저장소를 쓸 수 없을 때의 경고(기록 화면·기록 도전 설정 — 같은 문장, 마침표 없음). */
export const STORAGE_WARNING = '이 브라우저에서는 기록을 저장할 수 없어 창을 닫으면 사라집니다';

/** 노면 이름(「기록」을 뺀 것 — 기록 화면 기록 도전 줄의 칸, 랭킹 판의 트랙 이름 아래 「마른 노면 · 1,284명」). */
export const SURFACE_NAME: Readonly<Record<Surface, string>> = { dry: '마른 노면', wet: '젖은 노면', snow: '눈 덮인 노면' };

/** 랭킹 화면의 이름: 그 화면 제목 · 들어가는 키(L)의 이름(결과 화면 · 기록 도전 설정 · 기록 화면) · 결과 판 순위 줄의 이름표. */
export const BOARD_LABEL = '랭킹';

/**
 * 랭킹 줄 고르기(1-c — 사용자 결정 3.6): 포커스한 줄 끝 칸의 「[Enter] 도전」(남의 줄은 그 사람 기록에, 내 줄은 내 기록에 — 같은 말)과
 * 표 아래 고정 안내 한 줄(사용자가 고른 문구 그대로 — 「반투명한 차」는 처음 보는 사람이 모르는 말이라 뺐다).
 */
export const PICK_CHIP_LABEL = '도전';
export const PICK_NOTE = '랭킹에 있는 누구와도 겨룰 수 있습니다. 고른 사람이 달렸던 그대로 함께 달립니다';

/** 받지 못한 것을 다시 받는 단추·조작 안내 줄의 이름(랭킹 화면의 못 불러옴 · 기록 화면의 「내 기록」 못 받음). */
export const RELOAD_LABEL = '다시 불러오기';

/**
 * 로그인 전 레이스 결과의 안내(계정 기록 설계 4절 — 손님 레이스는 기록이 남지 않는다. 이번 판도 남지 않으니 「다음 레이스부터」):
 * 결과표 아래 한 줄(App → Game.resultNote) + 조작 안내 줄의 「L 로그인」(결과 화면 — 3.2 검토: 로그인하면 둘 다 없다).
 */
export const GUEST_RACE_NOTE = '로그인하면 다음 레이스부터 기록이 남습니다';
