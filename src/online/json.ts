/** 서버 답 · 기억한 값 읽기(JSON)에 같이 쓰는 도우미. */

/** JSON 객체로 볼 수 있는 값(null · 배열이 아닌 객체). */
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON 글 → 값. 읽을 수 없으면 undefined(던지지 않는다). */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
