import type {
  RealtimeClientId,
  RealtimeTimestampMs
} from '@shapeshift-labs/frontier-realtime';

export interface RealtimeRateLimitOptions {
  readonly capacity: number;
  readonly refillPerSecond: number;
  readonly now?: () => RealtimeTimestampMs;
}

export interface RealtimeRateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterMs: number;
}

export interface RealtimeRateLimiter {
  allow(clientId: RealtimeClientId, cost?: number, nowMs?: RealtimeTimestampMs): RealtimeRateLimitDecision;
  reset(clientId?: RealtimeClientId): void;
}

interface Bucket {
  tokens: number;
  updatedAtMs: number;
}

export function createRateLimiter(options: RealtimeRateLimitOptions): RealtimeRateLimiter {
  if (!Number.isFinite(options.capacity) || options.capacity <= 0) throw new TypeError('capacity must be positive');
  if (!Number.isFinite(options.refillPerSecond) || options.refillPerSecond <= 0) {
    throw new TypeError('refillPerSecond must be positive');
  }
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  return {
    allow(clientId: RealtimeClientId, cost = 1, nowMs = now()) {
      if (typeof clientId !== 'string' || clientId.length === 0) throw new TypeError('clientId must be a non-empty string');
      if (!Number.isFinite(cost) || cost <= 0) throw new TypeError('cost must be positive');
      if (!Number.isFinite(nowMs)) throw new TypeError('nowMs must be finite');
      const bucket = refill(buckets.get(clientId) ?? { tokens: options.capacity, updatedAtMs: nowMs }, options, nowMs);
      if (bucket.tokens >= cost) {
        bucket.tokens -= cost;
        buckets.set(clientId, bucket);
        return { allowed: true, remaining: bucket.tokens, retryAfterMs: 0 };
      }
      buckets.set(clientId, bucket);
      const retryAfterMs = ((cost - bucket.tokens) / options.refillPerSecond) * 1000;
      return { allowed: false, remaining: bucket.tokens, retryAfterMs };
    },
    reset(clientId?: RealtimeClientId) {
      if (clientId === undefined) buckets.clear();
      else buckets.delete(clientId);
    }
  };
}

function refill(bucket: Bucket, options: RealtimeRateLimitOptions, nowMs: number): Bucket {
  const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);
  const tokens = Math.min(options.capacity, bucket.tokens + (elapsedMs / 1000) * options.refillPerSecond);
  return { tokens, updatedAtMs: nowMs };
}
