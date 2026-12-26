import type { Group, MeshStandardMaterial, Object3D } from 'three';
import type { Conditions } from '../../../../data/conditions';
import type { Floodlights } from './floodlights';

/** 실제 지형으로 구운 배경(알프스 · 레드 캐니언)이 트랙 장면에 내놓는 것. 자료는 늦게 온다. */
export interface LandScenery {
  group: Group;
  /** 밤의 투광등: 노면·난간도 이 불빛 그림을 읽는다. */
  floods: Floodlights;
  /** 반사맵에 넣는 성긴 땅과 산·절벽. */
  bakeProps: Group;
  /** 땅과 산·절벽이 다 와서 붙었고 빛도 지금 시간대의 것이다(못 받아도 끝난다). 조건이 바뀌어 빛을 다시 받으면 새 약속이 된다. */
  readonly ready: Promise<void>;
  /** ready가 끝났다. */
  readonly loaded: boolean;
  /** 늦게 바뀐 것(땅·산·절벽 도착, 시간대 빛 교체)을 알린다: 반사맵을 다시 굽는다. */
  onChange?: () => void;
  /** 붙이기 전에 셰이더를 짓는다(붙는 프레임이 멈추지 않게). Game이 채운다. */
  warm?: (root: Object3D) => Promise<void>;
  /** 이곳의 흙먼지를 도로와 연석에 덧씌운다. 없으면 그대로 둔다. */
  dress?<M extends MeshStandardMaterial>(what: 'road' | 'curb', material: M): M;
  /** 그 자리의 땅에 해가 닿는 정도(0~1)와 투광등의 불빛(등을 다 켰을 때): 연기 · 먼지 · 물보라가 그 빛을 받는다. */
  sunAt?(x: number, z: number): number;
  lampAt?(x: number, z: number): number;
  /** 조건마다 따로 받는 빛(알프스의 산)을 받아 두기만 한다(TrackScene.prepare). 받지 못해도 끝난다. 처음에 다 받아 두는 배경이면 없다. */
  prepare?(c: Conditions): Promise<void>;
  applyConditions(c: Conditions): void;
  /** 지금 조건의 것이 아닌 빛을 내놓는다(TrackScene.release). */
  release?(): void;
  dispose(): void;
}
