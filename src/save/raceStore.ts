import { isNum } from '../online/json';
import { MAX_RACE_LAP_MS, checkRaceResult } from '../online/raceResult';
import type { RaceResult, RaceTrackRow } from '../online/types';
import type { DeferredWriter } from './deferredWriter';
import {
  emptyCopy,
  laterServer,
  mergeCopies,
  mergeLocal,
  mergeSettled,
  parseCopy,
  readRows,
  serialize,
  settledOf,
  type LocalRace,
  type RaceCopy,
  type Settled,
} from './raceCopy';
import { setItemFreeing, type StorageChange, type StorageEventSource, type StorageLike } from './store';

/** 서버 「내 기록」 요청 표(beginFetch): 요청을 시작한 차례(ISO — 답은 이 차례로 견준다)와 그때 이미 보낸 판. */
export interface FetchTicket {
  readonly at: string;
  readonly sent: readonly Settled[];
}

/**
 * 새 요청 표의 시각: 지금, 단 가진 답의 표·이 탭이 앞서 내준 표보다는 늦게 — 같은 ms에 다시 시작하거나 시계가 뒤로 가도 이 탭의 새 답이 이긴다.
 * 다른 탭이 내준 표보다 늦은 것은 시계가 뒤로 가지 않을 때만이다.
 */
function nextAt(...prev: (string | undefined)[]): string {
  let after = -Infinity;
  for (const p of prev) if (p !== undefined) after = Math.max(after, Date.parse(p) + 1);
  return new Date(Math.max(Date.now(), after)).toISOString();
}

/** km를 천분의 일로(서버의 numeric 합처럼 0.1 + 0.2 = 0.3). */
const roundKm = (km: number): number => Math.round(km * 1000) / 1000;

/**
 * 계정 하나의 레이스 기록 사본(localStorage, 키는 부른 쪽이 accountKey로): 마지막 서버 답 + 이 PC에서 낸 판(보냈는지).
 * 보이는 값 = 서버 줄 ⊕ 이 PC의 판 전부(합계 표를 따로 두지 않는다). 서버 답에 든 판(요청 표의 보낸 판)은 applyServer가 이 PC의 판에서 뺀다.
 * 쓰기는 모두 DeferredWriter로(주행 중에는 미룬다) — 쓸 때 저장소의 최신(다른 탭)과 합쳐 쓴다. 한도에 걸리면 freeSpace(다른 계정 사본 — AccountRecords)로
 * 비우며 다시 쓰고, 그래도 못 쓰면 메모리에만(`persistent = false`). 계정을 지우면 close(그 뒤로는 메모리에만).
 */
export class RaceStore {
  persistent: boolean;
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly writer: DeferredWriter;
  /** 한도에 걸렸을 때 다른 곳을 비운다(비웠는지). */
  private readonly freeSpace: (() => boolean) | undefined;
  private copy: RaceCopy;
  /** 이 탭이 마지막으로 내준 요청 표의 시각(표 시각은 탭 안에서 늘 늘어난다). */
  private lastTicketAt: string | undefined;

  constructor(storage: StorageLike | null, key: string, writer: DeferredWriter, freeSpace?: () => boolean) {
    this.storage = storage;
    this.key = key;
    this.writer = writer;
    this.freeSpace = freeSpace;
    this.persistent = storage !== null;
    this.copy = this.read()?.copy ?? emptyCopy();
  }

  /** 계정을 지울 때: 미룬 쓰기·합치기를 버리고 그 뒤로는 저장소에 쓰지 않는다(늦은 보냄 표시·서버 답이 지운 키를 다시 만들지 않게). */
  close(): void {
    this.persistent = false;
    this.writer.drop(this.key);
    this.writer.drop(`${this.key}:pull`);
  }

  /**
   * 결승 직후 한 판을 남긴다. 10분 넘는(유한한) 랩은 랩만 비운다(판은 센다). 그래도 검사를 통과하지 못하면(무한대 랩 등) 남기지 않는다.
   * 이미 정리된 판이면 그대로 둔다.
   */
  add(result: RaceResult): void {
    const lap = result.bestLapMs;
    const checked = checkRaceResult({ ...result, bestLapMs: isNum(lap) && lap > MAX_RACE_LAP_MS ? null : lap });
    if (!checked) {
      console.warn('레이스 판 결과가 틀려 남기지 않는다', result);
      return;
    }
    if (this.copy.settled.some((s) => s.id === checked.id)) return;
    this.copy.local = mergeLocal(this.copy.local, [{ result: checked, date: new Date().toISOString(), sent: false }], this.copy.settled);
    this.save();
  }

  /**
   * 서버 「내 기록」 답을 한 번이라도 받았나(그 답은 사본에 남는다 — 다시 열어도, 다른 탭이 받은 답도). 아니면 이 PC에 그 계정의 사본이 아직 없는 것이다
   * (이 PC의 판만으로는 사본이라 하지 않는다 — 서버의 기록이 빠져 있다).
   * 기록 도전 사본만 받고 레이스 사본에 서버 답이 없는 드문 경우(레이스 쓰기만 용량에 걸림 등)에는 기록 화면의 받는 중·못 받음 뒤에 그 기록 도전 사본이
   * 가려진다 — 받아들인다(다음 받기가 채운다).
   */
  get fetched(): boolean {
    return this.copy.server !== null;
  }

  /** 그 트랙의 최고 랩 판(완주한 판이 없으면 undefined). */
  best(trackId: string): RaceTrackRow['best'] {
    return this.tracks().find((r) => r.trackId === trackId)?.best;
  }

  /**
   * 트랙별 줄(새 객체 — 고쳐도 사본은 그대로): 서버 줄에 이 PC의 판을 더한다(판 수·우승·거리, 최고는 빠른 쪽 — 같은 랩이면 먼저 있던 쪽).
   * 서버 줄 차례, 이 PC에만 있는 트랙은 그 뒤.
   */
  tracks(): RaceTrackRow[] {
    const rows = new Map<string, RaceTrackRow>();
    for (const r of this.copy.server?.rows ?? []) rows.set(r.trackId, r.best ? { ...r, best: { ...r.best } } : { ...r });
    for (const { result: r, date } of this.copy.local) {
      const row = rows.get(r.trackId) ?? { trackId: r.trackId, races: 0, wins: 0, distanceKm: 0 };
      row.races += 1;
      if (r.won) row.wins += 1;
      row.distanceKm += r.distanceKm;
      if (r.bestLapMs !== null && !(row.best && row.best.lapMs <= r.bestLapMs)) {
        row.best = { lapMs: r.bestLapMs, carId: r.carId, timeOfDay: r.timeOfDay, weather: r.weather, date };
      }
      rows.set(r.trackId, row);
    }
    for (const row of rows.values()) row.distanceKm = roundKm(row.distanceKm);
    return [...rows.values()];
  }

  /** 통산: 트랙 줄의 합. */
  stats(): { races: number; wins: number; distanceKm: number } {
    const sum = { races: 0, wins: 0, distanceKm: 0 };
    for (const r of this.tracks()) {
      sum.races += r.races;
      sum.wins += r.wins;
      sum.distanceKm += r.distanceKm;
    }
    sum.distanceKm = roundKm(sum.distanceKm);
    return sum;
  }

  /** 아직 보내지 않은 판(옛것부터). */
  unsent(): RaceResult[] {
    return this.copy.local.filter((e) => !e.sent).map((e) => e.result);
  }

  /** 서버가 받았다(같은 판을 다시 받은 것 포함). 서버 답에 들 때까지는 이 PC의 판으로 센다. */
  markSent(id: string): void {
    const e = this.find(id);
    if (!e || e.sent) return;
    this.copy.local = this.copy.local.map((x) => (x === e ? { ...x, sent: true } : x));
    this.save();
  }

  /** 서버가 끝내 받지 않는 판(다시 보내도 같은 4xx)을 지운다. 다른 탭의 사본에서 다시 들어오지 않게 정리된 판으로 남긴다. */
  discard(id: string): void {
    const e = this.find(id);
    if (!e) return;
    this.copy.settled = mergeSettled(this.copy.settled, [settledOf(e)]);
    this.copy.local = this.copy.local.filter((x) => x !== e);
    this.save();
  }

  /** 서버 「내 기록」 요청을 시작할 때 받는 표(답과 함께 applyServer에 낸다). */
  beginFetch(): FetchTicket {
    const at = nextAt(this.copy.server?.at, this.lastTicketAt);
    this.lastTicketAt = at;
    return { at, sent: this.copy.local.filter((e) => e.sent).map(settledOf) };
  }

  /**
   * 서버 「내 기록」의 레이스 줄을 받는다(t = 그 요청을 시작할 때의 표). 표의 보낸 판은 답에 들었으니 늘 정리한다 — 더 늦게 시작한 답이
   * 이미 있어도 (시계가 뒤로 가지 않으면) 그 답에도 들었다. 줄은 이 표가 가진 답보다 늦게 시작했을 때만 바꾼다(먼저 시작한 다른 탭의 답이 늦게 와도 덮지 않게).
   * 받는 사이에 보낸 판은 답에 들었는지 알 수 없어 남긴다: 들었으면 다음 답까지 잠깐 두 번 세지만, 빼면 들지 않았을 때 그 판이 사라진다.
   * 꼴이 틀린 답은 받지 않는다(false · 사본 그대로). 바뀐 것이 없으면(낡은 표의 보낸 판이 이미 정리됨) 쓰지 않는다.
   */
  applyServer(rows: unknown, t: FetchTicket): boolean {
    const clean = readRows(rows);
    if (!clean) {
      console.warn('서버 레이스 기록의 꼴이 틀려 받지 않는다', rows);
      return false;
    }
    const settled = mergeSettled(this.copy.settled, t.sent);
    const next: RaceCopy = {
      server: laterServer(this.copy.server, { rows: clean, at: t.at }),
      settled,
      local: mergeLocal(this.copy.local, [], settled),
    };
    const changed = serialize(next) !== serialize(this.copy);
    this.copy = next;
    if (changed) this.save();
    return true;
  }

  /**
   * 다른 탭이 이 키를 쓰면(또는 저장소를 비우면) 다시 읽어 합친다(mergeCopies). 합친 것이 저장소 원문과 다르면 쓴다(쓰개로 — 깨진 판도 바로 지운다).
   * 저장소에 이 키가 없으면(계정 지우기 · 비우기) 합치지도 되살리지도 않는다. 돌려준 함수를 부르면 그만 듣는다.
   * 합치기도 쓰개에 맡긴다(주행 중이면 주행이 끝날 때 — GhostStore.listen과 같은 자리 `:pull`).
   */
  listen(target: StorageEventSource): () => void {
    const onStorage = (e: StorageChange): void => {
      if (e.key !== null && e.key !== this.key) return;
      this.writer.write(`${this.key}:pull`, () => this.pull());
    };
    target.addEventListener('storage', onStorage);
    return () => target.removeEventListener('storage', onStorage);
  }

  /** 저장소의 최신과 합친다(listen이 쓰개로 부른다). */
  private pull(): void {
    const stored = this.read();
    if (!stored || stored.raw === null) return;
    this.copy = mergeCopies(this.copy, stored.copy);
    if (serialize(this.copy) !== stored.raw) this.save();
  }

  private find(id: string): LocalRace | undefined {
    return this.copy.local.find((x) => x.result.id === id);
  }

  /** 저장소의 원문과 그 사본. 저장소를 못 쓰거나(차단) 다음 판의 꼴이면 persistent를 내리고 undefined. */
  private read(): { raw: string | null; copy: RaceCopy } | undefined {
    if (!this.storage || !this.persistent) return undefined;
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      this.persistent = false;
      return undefined;
    }
    const copy = parseCopy(raw);
    if (copy === 'future') {
      this.persistent = false;
      return undefined;
    }
    return { raw, copy };
  }

  private save(): void {
    if (this.persistent) this.writer.write(this.key, () => this.persist());
  }

  /** 미뤄 둔 쓰기(쓰개가 부른다): 그사이 다른 탭이 쓴 것과 합쳐 쓴다. 한도에 걸리면 던지지 않고 freeSpace로 비우며 다시, 더 비울 것이 없으면 그때부터 메모리에만. */
  private persist(): void {
    const stored = this.read();
    if (!stored || !this.storage) return;
    this.copy = mergeCopies(this.copy, stored.copy);
    if (!setItemFreeing(this.storage, this.key, serialize(this.copy), () => this.freeSpace?.() ?? false)) this.persistent = false;
  }
}
