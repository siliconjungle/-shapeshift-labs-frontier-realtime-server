import {
  compareCommands,
  createTickClock,
  normalizeCommand,
  type RealtimeCommand,
  type RealtimeCommandAck,
  type RealtimeCommandRejection,
  type RealtimeClientId,
  type RealtimeRoomId,
  type RealtimeServerMessage,
  type RealtimeSnapshot
} from '@shapeshift-labs/frontier-realtime';
import { createSnapshotHistory } from './history.js';
import type {
  RealtimeCommandEnqueueResult,
  RealtimeRoomOptions,
  RealtimeRoomStats,
  RealtimeRoomStepResult,
  RealtimeServerClient,
  RealtimeServerCommandContext,
  RealtimeServerRoom
} from './types.js';
import { createRealtimeSessionStore } from './session.js';

interface MutableClient extends RealtimeServerClient {
  lastSeenMs: number;
  lastCommandSeq: number;
  lastSeenTick?: number;
  sessionId?: string;
  resumeToken?: string;
  resumed?: boolean;
  commandsThisTick: number;
  rateTick: number;
}

export function createRealtimeRoom<
  TState,
  TCommand extends RealtimeCommand = RealtimeCommand,
  TClientSnapshot = TState
>(options: RealtimeRoomOptions<TState, TCommand, TClientSnapshot>): RealtimeServerRoom<TState, TCommand, TClientSnapshot> {
  if (typeof options.roomId !== 'string' || options.roomId.length === 0) throw new TypeError('roomId must be a non-empty string');
  const now = options.now ?? Date.now;
  const clock = createTickClock({
    tickRate: options.tickRate,
    tickMs: options.tickMs,
    startTick: options.startTick,
    startTimeMs: options.startTimeMs
  });
  const history = createSnapshotHistory<TClientSnapshot>({ capacity: options.historyCapacity ?? 128 });
  const sessions = options.enableSessions === false ? null : createRealtimeSessionStore({
    ttlMs: options.sessionTtlMs,
    now,
    makeSessionId: options.makeSessionId,
    makeResumeToken: options.makeResumeToken
  });
  const maxQueuedCommands = options.maxQueuedCommands ?? 4096;
  const maxCommandsPerClientPerTick = options.maxCommandsPerClientPerTick ?? 64;
  if (!Number.isSafeInteger(maxQueuedCommands) || maxQueuedCommands < 1) throw new TypeError('maxQueuedCommands must be positive');
  if (!Number.isSafeInteger(maxCommandsPerClientPerTick) || maxCommandsPerClientPerTick < 1) {
    throw new TypeError('maxCommandsPerClientPerTick must be positive');
  }

  let state = options.initialState;
  let queue: TCommand[] = [];
  let acceptedCommands = 0;
  let rejectedCommands = 0;
  const clients = new Map<RealtimeClientId, MutableClient>();

  function buildSnapshot(clientId?: RealtimeClientId): RealtimeSnapshot<TClientSnapshot> {
    const nowMs = now();
    const snapshotState = options.selectSnapshot
      ? options.selectSnapshot(state, { roomId: options.roomId, clientId, tick: clock.tick, nowMs })
      : state as unknown as TClientSnapshot;
    return {
      tick: clock.tick,
      timeMs: nowMs,
      state: snapshotState,
      lastCommandSeqByClient: lastCommandSeqByClient(clients.values())
    };
  }

  function reject(command: Pick<RealtimeCommand, 'clientId' | 'seq' | 'id'>, reason: string): RealtimeCommandEnqueueResult {
    rejectedCommands++;
    return {
      accepted: false,
      queued: false,
      rejection: makeRejection(command, reason)
    };
  }

  const room: RealtimeServerRoom<TState, TCommand, TClientSnapshot> = {
    get roomId() {
      return options.roomId;
    },
    get tick() {
      return clock.tick;
    },
    get state() {
      return state;
    },
    get queuedCommands() {
      return queue.length;
    },
    join(clientId: RealtimeClientId, joinOptions = {}) {
      const joinedAtMs = now();
      const sessionResult = sessions?.resume({
        clientId,
        roomId: options.roomId,
        sessionId: joinOptions.sessionId,
        resumeToken: joinOptions.resumeToken,
        lastSeenTick: joinOptions.lastSeenTick
      });
      clients.set(clientId, {
        clientId,
        joinedAtMs,
        lastSeenMs: joinedAtMs,
        lastCommandSeq: sessionResult?.session.lastCommandSeq ?? 0,
        commandsThisTick: 0,
        rateTick: clock.tick,
        sessionId: sessionResult?.session.sessionId,
        resumeToken: sessionResult?.session.resumeToken,
        resumed: sessionResult?.resumed,
        lastSeenTick: sessionResult?.session.lastSeenTick
      });
      return {
        version: 1,
        type: 'welcome',
        roomId: options.roomId,
        clientId,
        snapshot: buildSnapshot(clientId),
        sessionId: sessionResult?.session.sessionId,
        resumeToken: sessionResult?.session.resumeToken,
        resumed: sessionResult?.resumed,
        lastSeenTick: sessionResult?.session.lastSeenTick
      };
    },
    leave(clientId: RealtimeClientId) {
      return clients.delete(clientId);
    },
    enqueue(command: TCommand) {
      let normalized: TCommand;
      try {
        normalized = normalizeCommand(command) as TCommand;
      } catch (error) {
        rejectedCommands++;
        return {
          accepted: false,
          queued: false,
          rejection: makeRejection(command as Partial<RealtimeCommand>, error instanceof Error ? error.message : 'invalid command')
        };
      }
      if (normalized.roomId !== undefined && normalized.roomId !== options.roomId) return reject(normalized, 'wrong room');
      const client = clients.get(normalized.clientId);
      if (!client) {
        if (!options.allowUnknownClients) return reject(normalized, 'unknown client');
        room.join(normalized.clientId);
      }
      const activeClient = clients.get(normalized.clientId);
      if (!activeClient) return reject(normalized, 'unknown client');
      if (normalized.seq <= activeClient.lastCommandSeq || queue.some((entry) => entry.clientId === normalized.clientId && entry.seq === normalized.seq)) {
        return reject(normalized, 'duplicate or old command');
      }
      if (activeClient.rateTick !== clock.tick) {
        activeClient.rateTick = clock.tick;
        activeClient.commandsThisTick = 0;
      }
      if (activeClient.commandsThisTick >= maxCommandsPerClientPerTick) return reject(normalized, 'rate limit');
      if (queue.length >= maxQueuedCommands) return reject(normalized, 'queue full');
      activeClient.commandsThisTick++;
      activeClient.lastSeenMs = now();
      activeClient.lastSeenTick = clock.tick;
      sessions?.touch(activeClient.clientId, options.roomId, clock.tick, activeClient.lastCommandSeq);
      queue.push(normalized);
      queue.sort(compareCommands);
      return { accepted: true, queued: true };
    },
    step(count = 1) {
      const advance = clock.step(count);
      const accepted: RealtimeCommandAck[] = [];
      const rejected: RealtimeCommandRejection[] = [];
      const pending = queue;
      queue = [];

      for (let index = 0; index < pending.length; index++) {
        const command = pending[index];
        const client = clients.get(command.clientId);
        if (!client) {
          rejected.push(makeRejection(command, 'unknown client'));
          continue;
        }
        const context: RealtimeServerCommandContext<TState> = {
          roomId: options.roomId,
          tick: clock.tick,
          nowMs: now(),
          client,
          state
        };
        const validation = options.validateCommand?.(state, command, context) ?? true;
        if (validation !== true) {
          const rejection = normalizeValidationRejection(command, validation);
          client.lastCommandSeq = Math.max(client.lastCommandSeq, command.seq);
          client.lastSeenMs = context.nowMs;
          client.lastSeenTick = clock.tick;
          sessions?.touch(client.clientId, options.roomId, clock.tick, client.lastCommandSeq);
          rejected.push(rejection);
          continue;
        }
        state = options.applyCommand(state, command, context);
        client.lastCommandSeq = Math.max(client.lastCommandSeq, command.seq);
        client.lastSeenMs = context.nowMs;
        client.lastSeenTick = clock.tick;
        sessions?.touch(client.clientId, options.roomId, clock.tick, client.lastCommandSeq);
        accepted.push({ clientId: command.clientId, seq: command.seq, commandId: command.id });
      }

      acceptedCommands += accepted.length;
      rejectedCommands += rejected.length;
      const snapshot = buildSnapshot();
      history.push(snapshot);
      const messages: RealtimeServerMessage<TClientSnapshot>[] = [
        { version: 1, type: 'snapshot', roomId: options.roomId, snapshot },
        ...accepted.map((ack) => ({ version: 1 as const, type: 'command-ack' as const, ack })),
        ...rejected.map((rejection) => ({ version: 1 as const, type: 'command-reject' as const, rejection }))
      ];
      return {
        tick: clock.tick,
        steps: advance.steps,
        state,
        snapshot,
        accepted,
        rejected,
        messages,
        processed: pending.length
      };
    },
    snapshotFor(clientId?: RealtimeClientId) {
      return buildSnapshot(clientId);
    },
    snapshotWindow(fromTick, toTick) {
      return history.window(fromTick, toTick);
    },
    client(clientId: RealtimeClientId) {
      return clients.get(clientId) ?? null;
    },
    getStats(): RealtimeRoomStats {
      return {
        clients: clients.size,
        sessions: sessions?.size ?? 0,
        queuedCommands: queue.length,
        acceptedCommands,
        rejectedCommands,
        snapshots: history.size
      };
    },
    clearQueue() {
      queue = [];
    }
  };

  history.push(buildSnapshot());
  return room;
}

function lastCommandSeqByClient(clients?: Iterable<RealtimeServerClient>): Record<string, number> {
  const map: Record<string, number> = {};
  if (!clients) return map;
  for (const client of clients) map[client.clientId] = client.lastCommandSeq;
  return map;
}

function makeRejection(command: Pick<Partial<RealtimeCommand>, 'clientId' | 'seq' | 'id'>, reason: string): RealtimeCommandRejection {
  return {
    clientId: typeof command.clientId === 'string' ? command.clientId : '',
    seq: Number.isSafeInteger(command.seq) ? command.seq as number : 0,
    commandId: typeof command.id === 'string' ? command.id : undefined,
    reason
  };
}

function normalizeValidationRejection(command: RealtimeCommand, validation: false | string | RealtimeCommandRejection): RealtimeCommandRejection {
  if (validation === false) return makeRejection(command, 'rejected');
  if (typeof validation === 'string') return makeRejection(command, validation);
  return validation;
}
