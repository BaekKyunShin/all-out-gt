// 고정 시간 페이지 시계(shots.mjs·lap.mjs가 쓴다): page.addInitScript(clockScript)로 페이지 스크립트보다 먼저 심고,
// window.__shots.run(n)으로 1/60초씩 n프레임을 돌린 직후 캔버스를 PNG data URL로 읽는다. 자세한 규칙은 shots.mjs 첫 주석.
/** 페이지 안에서 시간을 쥐는 스크립트(페이지 스크립트보다 먼저 돈다). */
export function clockScript() {
  const realRaf = window.requestAnimationFrame.bind(window);
  const realNow = performance.now.bind(performance);
  const EPOCH = 1764547200000; // 2025-12-01T00:00:00Z
  let now = 1000;
  let queue = [];
  let nextId = 1;
  let seed = 0x9e3779b9;
  const rand = () => {
    // mulberry32
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = rand;
  performance.now = () => now;
  const RealDate = Date;
  Date.now = () => EPOCH + now;
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.push([id, cb]);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    queue = queue.filter(([i]) => i !== id);
  };
  const shots = {
    frames: 0,
    realNow,
    realRaf,
    RealDate,
    /** 시계를 1/60초 밀고 한 프레임을 돌린다. */
    step() {
      const cbs = queue;
      queue = [];
      now += 1000 / 60;
      for (const [, cb] of cbs) cb(now);
      shots.frames++;
    },
    /** n프레임을 1/60초씩 돌리고 마지막 프레임 직후 캔버스를 PNG data URL로 읽는다. */
    run(n) {
      return new Promise((done) => {
        let left = n;
        const pump = () => {
          shots.step();
          left--;
          if (left > 0) {
            realRaf(pump);
            return;
          }
          const canvas = document.querySelector('canvas');
          done(canvas ? canvas.toDataURL('image/png') : null);
        };
        realRaf(pump);
      });
    },
    reseed(s) {
      seed = s;
    },
    pending: () => queue.length,
  };
  window.__shots = shots;
}
