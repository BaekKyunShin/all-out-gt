import { runAtlasJob, type AtlasJob, type AtlasResult } from './atlas';

const port = self as unknown as { onmessage: ((e: MessageEvent<AtlasJob>) => void) | null; postMessage(m: AtlasResult, transfer?: Transferable[]): void };

port.onmessage = (e) => {
  const { id } = e.data;
  runAtlasJob(e.data).then(
    (layers) => port.postMessage({ id, layers }, layers.flat().map((d) => d.buffer as ArrayBuffer)),
    (err: unknown) => port.postMessage({ id, error: String(err) }),
  );
};
