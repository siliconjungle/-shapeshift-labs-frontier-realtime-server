import type {
  RealtimeSnapshot,
  RealtimeTick
} from '@shapeshift-labs/frontier-realtime';

export interface RealtimeSnapshotHistoryOptions {
  readonly capacity?: number;
}

export interface RealtimeSnapshotHistory<TState = unknown> {
  readonly capacity: number;
  readonly size: number;
  readonly firstTick: RealtimeTick | null;
  readonly latestTick: RealtimeTick | null;
  push(snapshot: RealtimeSnapshot<TState>): void;
  latest(): RealtimeSnapshot<TState> | null;
  get(tick: RealtimeTick): RealtimeSnapshot<TState> | null;
  atOrBefore(tick: RealtimeTick): RealtimeSnapshot<TState> | null;
  window(fromTick: RealtimeTick, toTick?: RealtimeTick): RealtimeSnapshot<TState>[];
  clear(): void;
}

export function createSnapshotHistory<TState = unknown>(
  options: RealtimeSnapshotHistoryOptions = {}
): RealtimeSnapshotHistory<TState> {
  const capacity = options.capacity ?? 128;
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new TypeError('capacity must be a positive safe integer');
  let snapshots: RealtimeSnapshot<TState>[] = [];

  return {
    get capacity() {
      return capacity;
    },
    get size() {
      return snapshots.length;
    },
    get firstTick() {
      return snapshots.length === 0 ? null : snapshots[0].tick;
    },
    get latestTick() {
      return snapshots.length === 0 ? null : snapshots[snapshots.length - 1].tick;
    },
    push(snapshot: RealtimeSnapshot<TState>) {
      validateSnapshotTick(snapshot.tick);
      snapshots = insertSnapshot(snapshots, snapshot, capacity);
    },
    latest() {
      return snapshots.length === 0 ? null : snapshots[snapshots.length - 1];
    },
    get(tick: RealtimeTick) {
      validateSnapshotTick(tick);
      const index = findExactIndex(snapshots, tick);
      return index < 0 ? null : snapshots[index];
    },
    atOrBefore(tick: RealtimeTick) {
      validateSnapshotTick(tick);
      const index = findAtOrBeforeIndex(snapshots, tick);
      return index < 0 ? null : snapshots[index];
    },
    window(fromTick: RealtimeTick, toTick = Number.MAX_SAFE_INTEGER) {
      validateSnapshotTick(fromTick);
      validateSnapshotTick(toTick);
      if (toTick < fromTick) return [];
      const out: RealtimeSnapshot<TState>[] = [];
      for (let index = 0; index < snapshots.length; index++) {
        const snapshot = snapshots[index];
        if (snapshot.tick >= fromTick && snapshot.tick <= toTick) out.push(snapshot);
      }
      return out;
    },
    clear() {
      snapshots = [];
    }
  };
}

function insertSnapshot<TState>(
  snapshots: readonly RealtimeSnapshot<TState>[],
  snapshot: RealtimeSnapshot<TState>,
  capacity: number
): RealtimeSnapshot<TState>[] {
  const next = snapshots.slice();
  const exact = findExactIndex(next, snapshot.tick);
  if (exact >= 0) {
    next[exact] = snapshot;
  } else {
    const atOrBefore = findAtOrBeforeIndex(next, snapshot.tick);
    next.splice(atOrBefore + 1, 0, snapshot);
  }
  if (next.length > capacity) next.splice(0, next.length - capacity);
  return next;
}

function findExactIndex<TState>(snapshots: readonly RealtimeSnapshot<TState>[], tick: RealtimeTick): number {
  let low = 0;
  let high = snapshots.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const value = snapshots[mid].tick;
    if (value === tick) return mid;
    if (value < tick) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}

function findAtOrBeforeIndex<TState>(snapshots: readonly RealtimeSnapshot<TState>[], tick: RealtimeTick): number {
  let low = 0;
  let high = snapshots.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (snapshots[mid].tick <= tick) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

function validateSnapshotTick(tick: number): void {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new TypeError('tick must be a non-negative safe integer');
}
