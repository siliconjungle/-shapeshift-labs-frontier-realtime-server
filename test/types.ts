import { createCommandSource, type RealtimeCommand } from '@shapeshift-labs/frontier-realtime';
import {
  createRealtimeSessionStore,
  createRateLimiter,
  createRealtimeRoom,
  createSnapshotHistory,
  type RealtimeServerRoom
} from '../dist/index.js';
import { createSnapshotHistory as createSnapshotHistorySubpath } from '../dist/history.js';
import { createRateLimiter as createRateLimiterSubpath } from '../dist/rate-limit.js';
import { createRealtimeRoom as createRealtimeRoomSubpath } from '../dist/room.js';

interface State {
  x: number;
}

interface MovePayload {
  dx: number;
}

type MoveCommand = RealtimeCommand<MovePayload>;

const source = createCommandSource({ clientId: 'client-a' });
const room: RealtimeServerRoom<State, MoveCommand> = createRealtimeRoom<State, MoveCommand>({
  roomId: 'room-1',
  initialState: { x: 0 },
  applyCommand: (state, command) => ({ x: state.x + command.payload.dx }),
  validateCommand: (_state, command) => command.payload.dx < 10 || 'too fast'
});

createRealtimeRoomSubpath<State, MoveCommand>({
  roomId: 'room-2',
  initialState: { x: 0 },
  applyCommand: (state, command) => ({ x: state.x + command.payload.dx })
});

room.join('client-a');
room.enqueue(source.create('move', { dx: 1 }, { roomId: 'room-1' }));
room.step();

const history = createSnapshotHistory<State>();
const history2 = createSnapshotHistorySubpath<State>();
history.push({ tick: 1, state: { x: 1 } });
history2.push({ tick: 1, state: { x: 1 } });

const limiter = createRateLimiter({ capacity: 1, refillPerSecond: 1 });
const limiter2 = createRateLimiterSubpath({ capacity: 1, refillPerSecond: 1 });
limiter.allow('client-a');
limiter2.allow('client-a');

const sessions = createRealtimeSessionStore();
const session = sessions.create('client-a', 'room-1');
room.join('client-a', { sessionId: session.sessionId, resumeToken: session.resumeToken });
room.snapshotWindow(0);
