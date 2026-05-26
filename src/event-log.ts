import type {
  EventLog,
  EventLogRecord
} from '@shapeshift-labs/frontier-event-log';
import { createEventLog } from '@shapeshift-labs/frontier-event-log';
import type { RealtimeRoomStepResult } from './types.js';

export type RealtimeEventLogValue =
  | {
      readonly kind: 'realtime-snapshot';
      readonly roomId: string;
      readonly tick: number;
      readonly snapshot: unknown;
    };

export interface RealtimeEventLogOptions {
  readonly capacity?: number;
  readonly now?: () => number;
}

export function createRealtimeEventLog(options: RealtimeEventLogOptions = {}): EventLog {
  return createEventLog({
    capacity: options.capacity,
    now: options.now
  });
}

export function appendRealtimeStepToEventLog<TState, TClientSnapshot>(
  log: EventLog,
  roomId: string,
  step: RealtimeRoomStepResult<TState, TClientSnapshot>
): EventLogRecord[] {
  const records: EventLogRecord[] = [];
  for (const message of step.messages) {
    if (message.type === 'snapshot') {
      records.push(log.append({
        key: roomId + ':snapshot:' + step.tick,
        value: {
          kind: 'realtime-snapshot',
          roomId,
          tick: step.tick,
          snapshot: message.snapshot
        } as never
      }));
    }
  }
  return records;
}
