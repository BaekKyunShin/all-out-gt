/** 물리 한 틱(초): 120Hz 고정 스텝. 게임 루프·기록 도전·(온라인 기록판의) 검증이 모두 이 값으로 돈다. */
export const SIM_STEP = 1 / 120;
/** 1초에 도는 틱의 수와 한 틱의 길이(ms). */
export const SIM_HZ = 1 / SIM_STEP;
export const TICK_MS = SIM_STEP * 1000;

/** 시간 차 표지 간격(m): 달린 거리 이만큼마다 처음 지난 시각을 남겨 같은 거리끼리 비교한다. */
export const MARK_M = 10;

/**
 * 기록 도전 한 판에서 남기는 최대 틱 수(10분): 이보다 오래 걸린 판은 한도에서 기록을 멈추고 저장하지 않는다(결승해 시각은 본다).
 * 멈춰 선 채 창을 켜 두면 기록이 30분에 약 2MB씩 자라 localStorage 한도를 넘길 수 있다(첫 판은 늘 저장한다).
 * 1-b 검증(`checkInputLog`, race/inputLogCheck.ts)도 이 값으로 조작 기록의 틱 수를 막는다(같은 상수를 쓴다).
 */
export const MAX_RECORD_TICKS = Math.round((10 * 60) / SIM_STEP);
