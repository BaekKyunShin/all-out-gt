// 일을 스레드에 나눠 준다. 모듈의 이름 붙은 함수(job, shared)를 스레드마다 하나씩 돌린다 — shared의 격자는 SharedArrayBuffer라 복사하지 않는다.
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

export async function parallel(moduleUrl, fn, jobs, shared = {}, threads = availableParallelism() - 1) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(threads, jobs.length) }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(new URL('./worker.mjs', import.meta.url)), { workerData: { moduleUrl, fn, shared }, resourceLimits: { maxOldGenerationSizeMb: 6144 } });
    let at = -1;
    const feed = () => {
      at = next++;
      if (at < jobs.length) w.postMessage(jobs[at]);
      else {
        resolve();
        w.terminate();
      }
    };
    w.on('message', (m) => {
      if (m.error) {
        reject(new Error(m.error));
        w.terminate();
        return;
      }
      if (!m.ready) out[at] = m.result;
      feed();
    });
    w.on('error', reject);
  })));
  return out;
}
