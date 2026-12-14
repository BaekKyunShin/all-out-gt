/**
 * 계정별 사본(기록 도전 · 레이스)의 저장 키. 닉네임이 아니라 계정 번호로 나눈다 — 계정을 지우면 다른 사람이 같은 닉네임을 다시 쓸 수 있어,
 * 같은 PC에서 남의 사본이 보이면 안 된다. 키를 짓는 곳은 여기뿐이다(accountKeys.test.ts가 src를 훑어 지킨다). 접두어는 옛 이름 그대로.
 */
export const accountKey = (id: number, part: 'ghosts' | 'race'): string => `apex-overdrive:acct:${id}:${part}`;
