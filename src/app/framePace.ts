import { vsyncTimestamps } from './qualityAdvice';

/** 60fps 시간표 한 칸(ms). */
const SLOT = 1000 / 60;
/**
 * 칸 안에서 어긋난 것 가운데 다음 칸을 옮기는 몫. 흔들림은 앞뒤로 지워지지만, 정말로 60fps보다 느리면 어긋남이 한쪽으로 쌓여 반 칸을 넘는다(놓친 프레임).
 * 이 값이면 그 경계가 약 58fps — 해상도 자동 조절이 「조금씩 계속 끊긴다」고 보는 3%(render/core/dynamicResolution.ts slowShare)와 같다.
 */
const FOLLOW = 0.06;
/** 이 화면의 한 칸을 배우는 빠르기(프레임마다 어긋난 몫). 1초쯤이면 따라간다. */
const LEARN = 0.05;

/**
 * 해상도 자동 조절에 넣을 프레임 간격(사파리): 크롬과 파이어폭스는 rAF 시각을 화면이 갱신되는 때에 맞춰 적어 간격이 늘 주기의 배수다. 사파리는 그리기를
 * 시작한 때를 1ms 단위로 적는다 — 한 장도 빠뜨리지 않은 60fps인데 간격은 14~19ms로 흔들린다. 그대로 넣으면 18ms를 넘는 것이 여섯에 하나라, 멀쩡한 맥을
 * 느리다고 읽어 가장 흐린 단계까지 낮추고 다시 올리지 않는다(2026-12-27, 진짜 사파리 27).
 *
 * 늦게 적힌 만큼 다음 간격이 짧다 → 앞 프레임에서 한 칸 뒤에 가까우면(반 칸 안) 그 칸에 온 것으로 읽는다. 더 어긋난 것은 정말로 놓친 프레임이거나
 * 60fps보다 빠른 화면이라 적힌 그대로 쓴다. 더한 값은 진짜 시각과 반 칸 넘게 벌어지지 않는다.
 *
 * 60fps보다 조금 빠른 화면(75Hz · 144Hz 모니터의 사파리는 75 · 72fps)에서는 한 칸을 그 주기로 줄인다. 60fps보다 길게 늘리지는 않는다 — 정말로 느린 것이다.
 *
 * 느린지를 볼 때만 쓴다: 차를 움직이는 시각으로 쓰면 주기를 배우는 동안 떨린다.
 */
export function steadyPace(): (time: number) => number {
  let at: number | undefined;
  let seen = 0;
  let slot = SLOT;
  return (time) => {
    const was = at, gap = time - seen;
    seen = time;
    if (was === undefined) return (at = time), 0;
    if (Math.abs(gap - slot) < slot / 2) slot = Math.min(SLOT, slot + LEARN * (gap - slot));
    const due = was + slot, off = time - due;
    // 방금 읽은 것보다 이르면(멎었다가 몰아 부른 프레임) 뒤로 가지 않는다
    at = Math.abs(off) < slot / 2 ? due + FOLLOW * off : Math.max(was, time);
    return at - was;
  };
}

/** 적힌 그대로의 간격. */
function plainPace(): (time: number) => number {
  let at: number | undefined;
  return (time) => {
    const was = at ?? time;
    at = time;
    return time - was;
  };
}

/** 프레임마다 rAF 시각을 넣으면 직전 프레임부터의 간격(ms, 첫 프레임은 0). 화면 갱신에 맞춰 적는 브라우저는 적힌 그대로, 사파리는 골라서. */
export const framePace = (userAgent: string): ((time: number) => number) => (vsyncTimestamps(userAgent) ? plainPace() : steadyPace());
