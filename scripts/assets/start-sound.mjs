// 출발 신호등 소리(Freesound) → public/assets/audio/start-{light,go}.flac. 실행: node scripts/assets/start-sound.mjs (ffmpeg · rubberband 필요 — brew install rubberband)
//  - 한 소리로 둘을 만든다: 출발은 원래 높이(1000Hz), 등은 한 옥타브 아래(500Hz) — 사용자가 여덟 가지를 듣고 골랐다(2026-12-27). 음색이 같아야 짝으로 들린다.
//  - 원본에서 소리가 시작하는 자리부터 잘라 끝을 부드럽게 닫고 크기를 맞춘다. 앞에 빈 자리가 있으면 등보다 늦게 들린다.
//  - 크기: 첫 0.2초를 작은 소리를 듣는 귀(A 가중)로 재어 출발 −16.5dB, 등은 0.5dB 위. 등이 7dB 작을 때는 맥북 소리를 낮추면 들리지 않았고, 1.5dB 작을 때도 살짝 작다고 했다(사용자, 2026-12-27). 게임 안의 크기는 src/audio/startVoice.ts의 LEVEL.
//  - flac으로 담는다: mp3 · m4a는 브라우저가 풀 때 앞에 몇십 ms가 비고, wav보다 가볍다.
//  - 출처는 public/assets/credits.json(게임 크레딧 화면)에 자동으로 넣는다.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { CACHE, OUT, addCredit, download, ensureDir } from './lib.mjs';

/**
 * 쓰는 소리. user = 미리듣기 주소의 뒷자리(로그인 없이 받는 고음질 mp3 — 라이선스는 원본과 같다), at · take = 원본에서 자르는 자리 · 길이(초).
 * 아래 둘은 length · close = 길이 · 닫는 시간(초), gain = 크기 배수, up = 올리는 반음, stretch = 늘이는 배수.
 */
const SOUND = { id: 213795, user: 4001802, title: 'Beep 1 sec.wav', author: 'austin1234575', license: 'CC0', at: 0, take: 0.95 };
const PARTS = [
  { name: 'light', up: -12, stretch: 1, length: 0.17, close: 0.05, gain: 0.593 },
  { name: 'go', up: 0, stretch: 1, length: 0.75, close: 0.2, gain: 0.3091 },
];

const cache = ensureDir(join(CACHE, 'audio'));
const out = ensureDir(join(OUT, 'audio'));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);

const file = await download(`https://cdn.freesound.org/previews/${Math.floor(SOUND.id / 1000)}/${SOUND.id}_${SOUND.user}-hq.mp3`, join(cache, `${SOUND.id}.mp3`));
const base = join(cache, 'base.wav');
ffmpeg('-i', file, '-af', `aresample=44100,atrim=start=${SOUND.at}:duration=${SOUND.take},asetpts=PTS-STARTPTS`, '-ac', '2', '-c:a', 'pcm_f32le', base);
for (const p of PARTS) {
  let from = base;
  if (p.up !== 0 || p.stretch !== 1) {
    // 앞뒤에 빈 자리를 붙여 첫소리가 뭉개지지 않게 옮기고, 붙인 자리는 다시 걷는다
    const padded = join(cache, 'padded.wav');
    ffmpeg('-i', base, '-af', 'adelay=50:all=1,apad=pad_dur=0.2', '-c:a', 'pcm_f32le', padded);
    from = join(cache, `${p.name}.wav`);
    execFileSync('rubberband', ['-3', '-q', '-p', String(p.up), '-t', String(p.stretch), padded, from], { stdio: 'ignore' });
  }
  const filter = ['silenceremove=start_periods=1:start_threshold=-34dB', `atrim=duration=${p.length}`, 'asetpts=PTS-STARTPTS', 'afade=t=in:d=0.001', `afade=t=out:st=${p.length - p.close}:d=${p.close}:curve=hsin`, `volume=${p.gain}`];
  ffmpeg('-i', from, '-af', filter.join(','), '-ac', '2', '-sample_fmt', 's16', '-compression_level', '12', '-map_metadata', '-1', join(out, `start-${p.name}.flac`));
}
addCredit({ key: 'sound-start', title: SOUND.title, authors: [SOUND.author], source: `https://freesound.org/s/${SOUND.id}/`, license: SOUND.license });
