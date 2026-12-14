import type { Surface } from '../data/challenge';

/**
 * 여러 화면(HUD·메뉴)이 같이 쓰는 화면 문구. 같은 행동·상태는 어디서나 같은 말이라(설계 docs/plans/2026-12-05-time-trial-design.md 2절)
 * 글을 한 곳에 둔다. 상수만 둔다 — 순수 뷰모델이 이것 때문에 화면 부품 모듈(CSS·DOM)을 가져오지 않게.
 */

/** 다시 하는 행동(주행 중 조작 안내·일시정지 키 판). */
export const RETRY_LABEL = '다시 시작';

/** 기록 도전 첫 판(견줄 기록 없음): 타워 머리 줄 오른쪽 메모. */
export const FIRST_RUN_NOTE = '첫 기록';

/** 저장소를 쓸 수 없을 때의 경고(기록 화면·기록 도전 설정 — 같은 문장, 마침표 없음). */
export const STORAGE_WARNING = '이 브라우저에서는 기록을 저장할 수 없어 창을 닫으면 사라집니다';

/** 노면 이름(「기록」을 뺀 것 — 기록 화면 기록 도전 줄의 칸, 랭킹 판의 트랙 이름 아래 「마른 노면 · 1,284명」). */
export const SURFACE_NAME: Readonly<Record<Surface, string>> = { dry: '마른 노면', wet: '젖은 노면', snow: '눈 덮인 노면' };

/**
 * 로그인 전 레이스 결과의 안내(계정 기록 설계 4절 — 손님 레이스는 기록이 남지 않는다. 이번 판도 남지 않으니 「다음 레이스부터」).
 * 시안 두 자리 — 결과표 아래 한 줄(NOTE) · 조작 안내 줄의 L 칸 이름(LOGIN) — 중 검토가 고른 하나만 남긴다(Task 3.4가 붙인다).
 */
export const GUEST_RACE_NOTE = '로그인하면 다음 레이스부터 기록이 남습니다';
export const GUEST_RACE_LOGIN = '로그인하고 기록 남기기';
