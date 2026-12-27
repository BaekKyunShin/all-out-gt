import type { WebGLRenderer } from 'three';
import { pairArrays } from '../../../core/pairArrays';
import type { QualitySettings } from '../../../core/quality';
import { download, joinStrips } from '../land/atlas';
import { AtlasPool } from '../land/atlasPool';
import { RELIEF } from '../land/relief';
import { hands } from '../land/workPool';
import { CANYON_META, canyonUrl } from './meta';
import { UnpackPool } from './unpack';

/** 땅 그림 한 장(4096²)을 나누는 띠의 수. */
const STRIPS = 4;

type Bytes = Uint8Array<ArrayBuffer>;

/**
 * 협곡 자료를 받고 그림을 푸는 곳. 만들자마자 모두 시작하므로, 장면을 짓기 전에 만들면(Game.headStart) 짓는 동안 워커가 먼저 푼다.
 * 물으면 하던 일을 넘겨주고, 끊겨서 다시 물으면 새로 받는다.
 */
export class CanyonFiles {
  readonly cut = new AbortController();
  /** 가까운 땅의 메시 단계. */
  readonly level: 'full' | 'lite';
  /** 블록 압축(BC1 · BC5)을 읽는 GPU인가. */
  readonly blocks: boolean;
  /** 층이 있는 두 채널 그림(절벽의 요철)도 압축해 올리는가. */
  readonly pairs: boolean;
  readonly unpack: UnpackPool;
  /** 그림은 한 무리의 워커가 나눠 푼다: 종류마다 따로 두면 한쪽이 노는 동안 다른 쪽이 줄 선다. */
  private readonly atlas: AtlasPool;
  /** 시작해 두었고 아직 아무도 묻지 않은 일(파일 이름). */
  private readonly ahead = new Map<string, Promise<unknown>>();

  constructor(renderer: WebGLRenderer, quality: Pick<QualitySettings, 'level'>) {
    const has = (name: string): boolean => renderer.extensions.has(name);
    this.level = quality.level === 'low' ? 'lite' : 'full';
    this.blocks = has('WEBGL_compressed_texture_s3tc') && has('WEBGL_compressed_texture_s3tc_srgb') && has('EXT_texture_compression_rgtc');
    this.pairs = this.blocks && pairArrays(renderer);
    this.atlas = new AtlasPool(hands(8), this.cut.signal);
    this.unpack = new UnpackPool(2, this.cut.signal);
    const begin = (file: string, job: Promise<unknown>): void => {
      job.catch(() => {}); // 실패는 물은 쪽이 받는다
      this.ahead.set(file, job);
    };
    for (const f of [`near_${this.level}`, 'plants', 'rocks', 'plants_far', 'far', 'floor', 'probe', 'under', 'height', 'height_far']) begin(`${f}.bin`, this.bytes(`${f}.bin`));
    for (const f of ['skyline', 'detail_ratio', 'detail_normal']) begin(`${f}.webp`, this.blob(`${f}.webp`));
    for (const what of ['color', 'normal'] as const) begin(`brush_${what}.webp`, this.brush(what));
    begin('ground_color.webp', this.ground());
    begin('far_color.webp', this.far());
    for (let l = 0; l < CANYON_META.wall.layers; l++) begin(`wall_${l}.webp`, this.wall(l));
  }

  /** 시작해 둔 일이면 넘겨주고 잊는다(풀어 둔 그림이 커서 두 벌을 쥐지 않는다). 없으면 지금 한다. */
  private take<T>(file: string, get: () => Promise<T>): Promise<T> {
    const begun = this.ahead.get(file) as Promise<T> | undefined;
    this.ahead.delete(file);
    return begun ?? get();
  }

  bytes(file: string): Promise<Bytes> {
    return this.take(file, async () => new Uint8Array(await (await download(canyonUrl(file), this.cut.signal)).arrayBuffer()));
  }

  blob(file: string): Promise<Blob> {
    return this.take(file, () => download(canyonUrl(file), this.cut.signal));
  }

  /** 절벽 한 층: [색 밉, 요철 밉]. */
  wall(layer: number): Promise<Uint8Array[][]> {
    const file = `wall_${layer}.webp`;
    return this.take(file, () => this.atlas.run({ kind: 'rock', url: canyonUrl(file), side: CANYON_META.wall.side, count: 1, compress: this.blocks, pairs: this.pairs }));
  }

  /** 가까운 땅: [색 밉, 요철 밉]. */
  ground(): Promise<Uint8Array[][]> {
    const side = CANYON_META.ground.size * 2;
    return this.take('ground_color.webp', async () => joinStrips(await this.strips('rock', 'ground_color.webp', side, STRIPS, side / STRIPS, RELIEF.reach)));
  }

  /** 먼 땅: 층마다 색 밉. */
  far(): Promise<Uint8Array[][]> {
    const { side, cells } = CANYON_META.far;
    return this.take('far_color.webp', async () => (await this.strips('color', 'far_color.webp', side, cells.length, side)).map((layer) => layer[0]!));
  }

  /** 덤불: 오려 낸 색(알파)이나 노멀. */
  brush(what: 'color' | 'normal'): Promise<Uint8Array[][]> {
    const file = `brush_${what}.webp`;
    return this.take(file, () => this.atlas.run({ kind: what === 'color' ? 'cutout' : 'plain', url: canyonUrl(file), side: 0, count: 1, compress: what === 'color' && this.blocks }));
  }

  /** 그림 한 장을 띠로 나눠 여러 워커가 푼다(4096² 한 장을 혼자 풀면 다른 그림이 다 끝난 뒤에도 기다린다). 받은 뒤에야 나누므로, 먼저 줄 선 절벽 앞에 끼운다. */
  private async strips(kind: 'color' | 'rock', file: string, side: number, count: number, rows: number, reach?: number): Promise<Uint8Array[][][]> {
    const url = await download(canyonUrl(file), this.cut.signal);
    return Promise.all(Array.from({ length: count }, (_, k) => this.atlas.run({ kind, url, side, count: 1, compress: this.blocks, strip: { from: k * rows, rows, reach } }, [], true)));
  }

  /** 다 풀었다: 워커를 내보낸다. */
  close(): void {
    this.ahead.clear();
    this.atlas.close();
    this.unpack.close();
  }

  /** 쓰지 않게 됐다: 받던 것까지 끊는다. */
  stop(): void {
    this.ahead.clear();
    this.cut.abort();
  }
}
