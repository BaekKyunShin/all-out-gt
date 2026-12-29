/** 서킷의 모습(건물 · 가로수 · 간판)을 짓는 시드: 언제 열어도 같은 서킷이다. */
export const SCENE_SEED = 7;

/** 혼자 하는 레이스의 시드 셋. */
export interface RaceSeeds {
  readonly scene: number;
  /** 상대 명단(차종 · 드라이버). 페이지를 여는 동안 그대로라, 메뉴에 서 있던 차의 모델을 다시 만들지 않고 출발한다. */
  readonly lineup: number;
  /** 이번 판 상대들의 실력. 부를 때마다 새로 뽑는다: 같은 상대라도 판마다 누가 빠른지 다르다. */
  skill(): number;
}

/** fixed = 주소의 seed: 있으면 셋 다 그 값이라 같은 레이스가 되풀이된다(시험 · 화면 비교). */
export function raceSeeds(fixed?: number, random: () => number = Math.random): RaceSeeds {
  const draw = (): number => fixed ?? Math.floor(random() * 2 ** 31);
  return { scene: fixed ?? SCENE_SEED, lineup: draw(), skill: draw };
}
