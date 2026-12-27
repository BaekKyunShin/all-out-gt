// workers.mjs가 띄우는 스레드 쪽(따로 둔다 — 부르는 모듈이 workers.mjs를 가져오므로 한 파일이면 서로 기다린다).
import { parentPort, workerData } from 'node:worker_threads';

const mod = await import(workerData.moduleUrl);
parentPort.on('message', async (job) => {
  try {
    parentPort.postMessage({ result: await mod[workerData.fn](job, workerData.shared) });
  } catch (e) {
    parentPort.postMessage({ error: e.stack });
  }
});
parentPort.postMessage({ ready: true });
