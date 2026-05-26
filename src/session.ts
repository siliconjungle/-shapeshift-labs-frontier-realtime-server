import type {
  RealtimeClientId,
  RealtimeRoomId,
  RealtimeTick,
  RealtimeTimestampMs
} from '@shapeshift-labs/frontier-realtime';

export interface RealtimeSessionRecord {
  readonly sessionId: string;
  readonly resumeToken: string;
  readonly clientId: RealtimeClientId;
  readonly roomId: RealtimeRoomId;
  readonly createdAtMs: RealtimeTimestampMs;
  readonly lastSeenMs: RealtimeTimestampMs;
  readonly lastSeenTick: RealtimeTick;
  readonly lastCommandSeq: number;
}

export interface RealtimeSessionStoreOptions {
  readonly ttlMs?: number;
  readonly now?: () => RealtimeTimestampMs;
  readonly makeSessionId?: (clientId: RealtimeClientId, roomId: RealtimeRoomId) => string;
  readonly makeResumeToken?: (clientId: RealtimeClientId, roomId: RealtimeRoomId, sessionId: string) => string;
}

export interface RealtimeSessionResumeInput {
  readonly clientId: RealtimeClientId;
  readonly roomId: RealtimeRoomId;
  readonly sessionId?: string;
  readonly resumeToken?: string;
  readonly lastSeenTick?: RealtimeTick;
}

export interface RealtimeSessionResumeResult {
  readonly session: RealtimeSessionRecord;
  readonly resumed: boolean;
}

export interface RealtimeSessionStore {
  readonly size: number;
  create(clientId: RealtimeClientId, roomId: RealtimeRoomId, lastSeenTick?: RealtimeTick, lastCommandSeq?: number): RealtimeSessionRecord;
  resume(input: RealtimeSessionResumeInput): RealtimeSessionResumeResult;
  touch(clientId: RealtimeClientId, roomId: RealtimeRoomId, tick: RealtimeTick, lastCommandSeq?: number): RealtimeSessionRecord | null;
  get(sessionId: string): RealtimeSessionRecord | null;
  delete(sessionId: string): boolean;
  sweep(nowMs?: RealtimeTimestampMs): number;
}

export function createRealtimeSessionStore(options: RealtimeSessionStoreOptions = {}): RealtimeSessionStore {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  const makeSessionId = options.makeSessionId ?? defaultSessionId;
  const makeResumeToken = options.makeResumeToken ?? defaultResumeToken;
  const sessions = new Map<string, RealtimeSessionRecord>();
  const byClientRoom = new Map<string, string>();
  let next = 1;

  function create(clientId: string, roomId: string, lastSeenTick = 0, lastCommandSeq = 0): RealtimeSessionRecord {
    const sessionId = makeSessionId(clientId, roomId) || roomId + ':' + clientId + ':' + next++;
    const resumeToken = makeResumeToken(clientId, roomId, sessionId);
    const record = freezeSession({
      sessionId,
      resumeToken,
      clientId,
      roomId,
      createdAtMs: now(),
      lastSeenMs: now(),
      lastSeenTick,
      lastCommandSeq
    });
    sessions.set(sessionId, record);
    byClientRoom.set(clientRoomKey(clientId, roomId), sessionId);
    return record;
  }

  function resume(input: RealtimeSessionResumeInput): RealtimeSessionResumeResult {
    sweep();
    const existing = input.sessionId === undefined ? null : sessions.get(input.sessionId) ?? null;
    if (
      existing &&
      existing.clientId === input.clientId &&
      existing.roomId === input.roomId &&
      existing.resumeToken === input.resumeToken
    ) {
      const touched = update(existing, input.lastSeenTick ?? existing.lastSeenTick, existing.lastCommandSeq);
      return { session: touched, resumed: true };
    }
    const knownSessionId = byClientRoom.get(clientRoomKey(input.clientId, input.roomId));
    const known = knownSessionId ? sessions.get(knownSessionId) : undefined;
    if (known) return { session: update(known, input.lastSeenTick ?? known.lastSeenTick, known.lastCommandSeq), resumed: false };
    return { session: create(input.clientId, input.roomId, input.lastSeenTick), resumed: false };
  }

  function touch(clientId: string, roomId: string, tick: number, lastCommandSeq?: number): RealtimeSessionRecord | null {
    const sessionId = byClientRoom.get(clientRoomKey(clientId, roomId));
    const session = sessionId ? sessions.get(sessionId) : undefined;
    return session ? update(session, tick, lastCommandSeq ?? session.lastCommandSeq) : null;
  }

  function update(session: RealtimeSessionRecord, tick: number, lastCommandSeq: number): RealtimeSessionRecord {
    const nextSession = freezeSession({
      ...session,
      lastSeenMs: now(),
      lastSeenTick: Math.max(session.lastSeenTick, tick),
      lastCommandSeq: Math.max(session.lastCommandSeq, lastCommandSeq)
    });
    sessions.set(session.sessionId, nextSession);
    byClientRoom.set(clientRoomKey(session.clientId, session.roomId), session.sessionId);
    return nextSession;
  }

  function sweep(nowMs = now()): number {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) return 0;
    let removed = 0;
    for (const session of sessions.values()) {
      if (nowMs - session.lastSeenMs <= ttlMs) continue;
      sessions.delete(session.sessionId);
      byClientRoom.delete(clientRoomKey(session.clientId, session.roomId));
      removed++;
    }
    return removed;
  }

  return {
    get size() {
      return sessions.size;
    },
    create,
    resume,
    touch,
    get(sessionId) {
      return sessions.get(sessionId) ?? null;
    },
    delete(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return false;
      sessions.delete(sessionId);
      byClientRoom.delete(clientRoomKey(session.clientId, session.roomId));
      return true;
    },
    sweep
  };

  function defaultSessionId(clientId: string, roomId: string): string {
    return roomId + ':' + clientId + ':' + next++;
  }
}

function defaultResumeToken(clientId: string, roomId: string, sessionId: string): string {
  return sessionId + ':' + roomId.length + ':' + clientId.length;
}

function freezeSession(session: RealtimeSessionRecord): RealtimeSessionRecord {
  return Object.freeze({ ...session });
}

function clientRoomKey(clientId: string, roomId: string): string {
  return roomId + '\n' + clientId;
}
