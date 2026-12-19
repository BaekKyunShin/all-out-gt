import type { StorageKeys } from './accountKeys';
import type { StorageChange, StorageEventSource, StorageLike } from './store';

/**
 * 시험용 메모리 저장소(localStorage 흉내 — 키 목록도 읽는다). 실패 흉내: quota(모든 값의 글자 수 합 상한 — 넘기는 setItem은 한도 오류) ·
 * full(setItem만 한도 오류 — 지우기는 된다) · failWrites(저장소 차단 — setItem은 한도 오류, removeItem은 막힘 오류) · failReads(getItem이 막힘 오류).
 * writes = 성공한 setItem·removeItem 수. onSet = setItem이 성공할 때마다(다른 탭에 storage 이벤트를 보내는 시험).
 */
export class MemStorage implements StorageLike, StorageKeys {
  readonly map: Map<string, string>;
  quota = Infinity;
  full = false;
  failWrites = false;
  failReads = false;
  writes = 0;
  onSet: ((key: string) => void) | undefined;

  /** initial = 처음부터 든 값(키 → 원문). */
  constructor(initial: Readonly<Record<string, string>> = {}) {
    this.map = new Map(Object.entries(initial));
  }

  get length(): number {
    return this.map.size;
  }

  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }

  getItem(k: string): string | null {
    if (this.failReads) throw new DOMException('막힘', 'SecurityError');
    return this.map.get(k) ?? null;
  }

  setItem(k: string, v: string): void {
    if (this.failWrites || this.full || this.used(k) + v.length > this.quota) throw new DOMException('가득', 'QuotaExceededError');
    this.map.set(k, v);
    this.writes++;
    this.onSet?.(k);
  }

  removeItem(k: string): void {
    if (this.failWrites) throw new DOMException('막힘', 'SecurityError');
    this.map.delete(k);
    this.writes++;
  }

  /** 든 값의 글자 수 합(except = 덮어쓸 키는 빼고). */
  used(except?: string): number {
    let n = 0;
    for (const [k, v] of this.map) if (k !== except) n += v.length;
    return n;
  }
}

/** 다른 탭의 storage 이벤트를 흉내 내는 창(브라우저에서는 window). fire로 이벤트를 보낸다. */
export class FakeWindow implements StorageEventSource {
  private readonly fns = new Set<(e: StorageChange) => void>();

  addEventListener(_type: 'storage', fn: (e: StorageChange) => void): void {
    this.fns.add(fn);
  }

  removeEventListener(_type: 'storage', fn: (e: StorageChange) => void): void {
    this.fns.delete(fn);
  }

  fire(key: string | null): void {
    for (const fn of this.fns) fn({ key });
  }

  /** 듣는 쪽 수. */
  get count(): number {
    return this.fns.size;
  }
}
