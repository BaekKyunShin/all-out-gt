import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * 3D 모델의 압축(meshopt)을 푼다. 차 한 대에 30~70ms라 화면이 멈칫하므로 일꾼 스레드에 넘기되, 일꾼이 막힌 PC(확장 프로그램 · 회사 정책 · CSP)와
 * 도는 도중에 죽은 경우에는 메인 스레드에서 푼다 — three의 디코더는 일꾼이 답하지 않으면 영영 끝나지 않는다. 모델을 받는 곳은 모두 이것을 쓴다.
 */
export type Meshopt = typeof MeshoptDecoder;
export type MeshDecoder = Meshopt & {
  /** 일꾼을 쓸 수 있는지 미리 알아본다: 모델을 받는 동안 끝나 있어, 푸는 일이 늦어지지 않는다. */
  warm(): void;
};

/** 기다리는 시간을 재는 눈금 · 처음 확인을 기다리는 눈금 수 · 푸는 일이 한 건도 안 끝날 때 기다리는 눈금 수. 눈금으로 재면 화면이 멈춘 동안은 세지 않는다. */
const TICK = 100, PROBE_TICKS = 10, SILENT_TICKS = 50;

/** 일꾼 스레드를 띄워 답(웹어셈블리도 되는지)이 오는지 본다. */
export function workerAnswers(): Promise<boolean> {
  return new Promise((done) => {
    let worker: Worker | undefined, url = '', ticks = 0;
    const end = (ok: boolean): void => {
      clearInterval(timer);
      worker?.terminate();
      URL.revokeObjectURL(url);
      done(ok);
    };
    const timer = setInterval(() => ++ticks >= PROBE_TICKS && end(false), TICK);
    try {
      url = URL.createObjectURL(new Blob(['WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0])).then(()=>postMessage(1),()=>postMessage(0))'], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.addEventListener('message', (e) => end(e.data === 1));
      worker.addEventListener('error', () => end(false));
    } catch {
      end(false);
    }
  });
}

export function createMeshDecoder(meshopt: Meshopt = MeshoptDecoder, probe: () => Promise<boolean> = workerAnswers): MeshDecoder {
  let aside: Promise<boolean> | undefined;
  /** 일꾼의 답을 기다리는 일들: 부르면 메인에서 푼다. */
  const waiting = new Set<() => void>();
  let silent = 0, watch: ReturnType<typeof setInterval> | undefined;

  const warm = (): Promise<boolean> =>
    (aside ??= probe().then((ok) => {
      if (ok) meshopt.useWorkers(1);
      return ok;
    }));
  const giveUp = (): void => {
    console.warn('압축을 푸는 일꾼 스레드가 답하지 않아 메인 스레드에서 풉니다.');
    aside = Promise.resolve(false);
    meshopt.useWorkers(0);
    for (const fall of [...waiting]) fall();
  };

  const decodeGltfBufferAsync: Meshopt['decodeGltfBufferAsync'] = async (count, size, source, mode, filter) => {
    const here = async (): Promise<Uint8Array> => {
      await meshopt.ready;
      const target = new Uint8Array(count * size);
      meshopt.decodeGltfBuffer(target, count, size, source, mode, filter);
      return target;
    };
    if (!(await warm())) return here();
    return new Promise((resolve, reject) => {
      const leave = (): void => {
        waiting.delete(fall);
        silent = 0;
        if (waiting.size > 0) return;
        clearInterval(watch);
        watch = undefined;
      };
      const fall = (): void => {
        leave();
        here().then(resolve, reject);
      };
      waiting.add(fall);
      watch ??= setInterval(() => ++silent >= SILENT_TICKS && giveUp(), TICK);
      meshopt.decodeGltfBufferAsync(count, size, source, mode, filter).then(
        (out) => {
          if (!waiting.has(fall)) return;
          leave();
          resolve(out);
        },
        () => waiting.has(fall) && fall(),
      );
    });
  };
  return { ...meshopt, decodeGltfBufferAsync, warm: () => void warm() };
}

export const meshDecoder = createMeshDecoder();
