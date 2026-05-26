import type {
  RealtimeClientId,
  RealtimeCommand,
  RealtimeCommandAck,
  RealtimeCommandRejection,
  RealtimeRoomId,
  RealtimeServerMessage,
  RealtimeSnapshot,
  RealtimeTick,
  RealtimeTimestampMs
} from '@shapeshift-labs/frontier-realtime';

export type RealtimeServerApplyCommand<
  TState,
  TCommand extends RealtimeCommand = RealtimeCommand
> = (state: TState, command: TCommand, context: RealtimeServerCommandContext<TState>) => TState;

export type RealtimeServerValidateCommand<
  TState,
  TCommand extends RealtimeCommand = RealtimeCommand
> = (
  state: TState,
  command: TCommand,
  context: RealtimeServerCommandContext<TState>
) => true | false | string | RealtimeCommandRejection;

export type RealtimeSnapshotSelector<TState, TClientSnapshot = TState> = (
  state: TState,
  context: RealtimeSnapshotSelectorContext
) => TClientSnapshot;

export interface RealtimeServerClient {
  readonly clientId: RealtimeClientId;
  readonly joinedAtMs: RealtimeTimestampMs;
  readonly lastSeenMs: RealtimeTimestampMs;
  readonly lastCommandSeq: number;
}

export interface RealtimeServerCommandContext<TState = unknown> {
  readonly roomId: RealtimeRoomId;
  readonly tick: RealtimeTick;
  readonly nowMs: RealtimeTimestampMs;
  readonly client: RealtimeServerClient;
  readonly state: TState;
}

export interface RealtimeSnapshotSelectorContext {
  readonly roomId: RealtimeRoomId;
  readonly clientId?: RealtimeClientId;
  readonly tick: RealtimeTick;
  readonly nowMs: RealtimeTimestampMs;
}

export interface RealtimeRoomOptions<
  TState,
  TCommand extends RealtimeCommand = RealtimeCommand,
  TClientSnapshot = TState
> {
  readonly roomId: RealtimeRoomId;
  readonly initialState: TState;
  readonly applyCommand: RealtimeServerApplyCommand<TState, TCommand>;
  readonly validateCommand?: RealtimeServerValidateCommand<TState, TCommand>;
  readonly selectSnapshot?: RealtimeSnapshotSelector<TState, TClientSnapshot>;
  readonly tickRate?: number;
  readonly tickMs?: number;
  readonly startTick?: RealtimeTick;
  readonly startTimeMs?: RealtimeTimestampMs;
  readonly now?: () => RealtimeTimestampMs;
  readonly historyCapacity?: number;
  readonly maxQueuedCommands?: number;
  readonly maxCommandsPerClientPerTick?: number;
  readonly allowUnknownClients?: boolean;
}

export interface RealtimeCommandEnqueueResult {
  readonly accepted: boolean;
  readonly queued: boolean;
  readonly rejection?: RealtimeCommandRejection;
}

export interface RealtimeRoomStepResult<TState, TClientSnapshot = TState> {
  readonly tick: RealtimeTick;
  readonly steps: number;
  readonly state: TState;
  readonly snapshot: RealtimeSnapshot<TClientSnapshot>;
  readonly accepted: readonly RealtimeCommandAck[];
  readonly rejected: readonly RealtimeCommandRejection[];
  readonly messages: readonly RealtimeServerMessage<TClientSnapshot>[];
  readonly processed: number;
}

export interface RealtimeRoomStats {
  readonly clients: number;
  readonly queuedCommands: number;
  readonly acceptedCommands: number;
  readonly rejectedCommands: number;
  readonly snapshots: number;
}

export interface RealtimeServerRoom<
  TState,
  TCommand extends RealtimeCommand = RealtimeCommand,
  TClientSnapshot = TState
> {
  readonly roomId: RealtimeRoomId;
  readonly tick: RealtimeTick;
  readonly state: TState;
  readonly queuedCommands: number;
  join(clientId: RealtimeClientId): RealtimeServerMessage<TClientSnapshot>;
  leave(clientId: RealtimeClientId): boolean;
  enqueue(command: TCommand): RealtimeCommandEnqueueResult;
  step(count?: number): RealtimeRoomStepResult<TState, TClientSnapshot>;
  snapshotFor(clientId?: RealtimeClientId): RealtimeSnapshot<TClientSnapshot>;
  client(clientId: RealtimeClientId): RealtimeServerClient | null;
  getStats(): RealtimeRoomStats;
  clearQueue(): void;
}
