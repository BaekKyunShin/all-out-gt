import { askAgain } from '../../core/askAgain';

/** deflate(zlib)로 담아 둔 파일(차 모델·알프스 메시)을 받아서 푸는 곳. 잃는 것은 없다 — 풀면 담기 전과 바이트까지 같다. */

/** 담아 둔 파일의 주소인가(배포에서는 뒤에 지문이 붙는다 — src/core/assetUrl.ts). */
export const isPacked = (url: string): boolean => /\.z(\?|$)/.test(url);

/** 푼다. 브라우저에 푸는 기능이 없으면(사파리 16.3·파이어폭스 112까지) three에 든 fflate로. */
export async function inflate(body: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === 'function') return new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const [{ unzlibSync }, bytes] = await Promise.all([import('three/addons/libs/fflate.module.js'), new Response(body).arrayBuffer()]);
  return new Uint8Array(unzlibSync(new Uint8Array(bytes)));
}

type Progress = (done: number) => void;

/** 받은 몫(0~1)을 알리며 흘려보낸다. 서버가 크기를 알려 주지 않으면 알리지 않는다. */
function counted(res: Response, tell: Progress): ReadableStream<Uint8Array<ArrayBuffer>> {
  const total = Number(res.headers.get('Content-Length'));
  const reader = res.body!.getReader();
  let got = 0;
  return new ReadableStream({
    async pull(out) {
      const { done, value } = await reader.read();
      if (done) return out.close();
      got += value.length;
      if (total > 0) tell(Math.min(1, got / total));
      out.enqueue(value);
    },
    cancel: (why) => reader.cancel(why),
  });
}

async function receive(url: string, tell: Progress): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await inflate(counted(res, tell))).buffer;
}

/** 받는 중인 파일. */
const flights = new Map<string, { bytes: Promise<ArrayBuffer>; watchers: Set<Progress> }>();

/** 받아서 푼다. 끊기면 한 번 더. onProgress = 받은 몫(0~1, 다시 받아도 뒤로 가지 않는다). 같은 파일을 한꺼번에 물으면(내 차와 같은 차종의 상대 차) 한 번만 받는다. */
export function fetchPacked(url: string, onProgress?: Progress): Promise<ArrayBuffer> {
  let flight = flights.get(url);
  if (!flight) {
    const watchers = new Set<Progress>();
    let best = 0;
    const tellAll = (done: number): void => {
      if (done <= best) return;
      best = done;
      for (const tell of watchers) tell(done);
    };
    const bytes = askAgain(() => receive(url, tellAll)).finally(() => flights.delete(url));
    flights.set(url, (flight = { bytes, watchers }));
  }
  if (onProgress) flight.watchers.add(onProgress);
  return flight.bytes;
}
