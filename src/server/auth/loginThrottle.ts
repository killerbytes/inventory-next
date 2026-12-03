import "server-only";

/**
 * Limits failed logins so passwords can't be guessed in bulk.
 *
 * Two counters run side by side:
 * - per username and IP: 5 failures lock that pair for 15 minutes, which stops
 *   one machine guessing without locking the real user out from elsewhere;
 * - per username alone: 20 failures from any IPs lock the username, because
 *   the IP comes from X-Forwarded-For and a client can make it up.
 *
 * Counts live in memory: they reset when the app restarts, and each server
 * keeps its own. That is enough while the app runs as a single instance.
 */

export interface LoginThrottleOptions {
  maxFailuresPerClient?: number;
  maxFailuresPerUser?: number;
  /** How long failures keep counting toward a lock. */
  windowMs?: number;
  /** How long a lock lasts. */
  lockMs?: number;
  /** Above this many entries, expired ones are swept and then the oldest dropped. */
  maxEntries?: number;
  now?: () => number;
}

interface Entry {
  failures: number;
  firstFailureAt: number;
  /** 0 while not locked. */
  lockedUntil: number;
}

const MINUTE = 60_000;

/** Long inputs are cut so a client can't fill memory with huge keys. */
const normalize = (value: string, max: number) =>
  value.trim().toLowerCase().slice(0, max);

export function createLoginThrottle(options: LoginThrottleOptions = {}) {
  const {
    maxFailuresPerClient = 5,
    maxFailuresPerUser = 20,
    windowMs = 15 * MINUTE,
    lockMs = 15 * MINUTE,
    maxEntries = 10_000,
    now = Date.now,
  } = options;

  const entries = new Map<string, Entry>();

  const keysFor = (username: string, ip: string): [string, number][] => {
    const user = normalize(username, 128);
    return [
      [`client:${user}:${normalize(ip, 64)}`, maxFailuresPerClient],
      [`user:${user}`, maxFailuresPerUser],
    ];
  };

  /** The entry if it still matters, deleting it once its lock or window has passed. */
  const live = (key: string, t: number): Entry | undefined => {
    const entry = entries.get(key);
    if (!entry) return undefined;
    const expired = entry.lockedUntil
      ? entry.lockedUntil <= t
      : t - entry.firstFailureAt >= windowMs;
    if (expired) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  };

  const prune = (t: number) => {
    if (entries.size <= maxEntries) return;
    for (const key of [...entries.keys()]) live(key, t);
    // Still too many: drop the oldest, which a Map keeps first.
    for (const key of entries.keys()) {
      if (entries.size <= maxEntries) break;
      entries.delete(key);
    }
  };

  return {
    /** Milliseconds until this username may try again from this IP; 0 when allowed. */
    retryAfterMs(username: string, ip: string): number {
      const t = now();
      let wait = 0;
      for (const [key] of keysFor(username, ip)) {
        const entry = live(key, t);
        if (entry?.lockedUntil) wait = Math.max(wait, entry.lockedUntil - t);
      }
      return wait;
    },

    recordFailure(username: string, ip: string): void {
      const t = now();
      for (const [key, max] of keysFor(username, ip)) {
        const entry = live(key, t) ?? { failures: 0, firstFailureAt: t, lockedUntil: 0 };
        entry.failures += 1;
        if (entry.failures >= max) entry.lockedUntil = t + lockMs;
        entries.set(key, entry);
      }
      prune(t);
    },

    /**
     * Clears this IP's failures for the username. The username-wide count is
     * left to expire, so logging in from one place doesn't reset guessing
     * spread across many IPs.
     */
    recordSuccess(username: string, ip: string): void {
      entries.delete(keysFor(username, ip)[0][0]);
    },

    /** For tests. */
    reset(): void {
      entries.clear();
    },

    /** For tests. */
    size(): number {
      return entries.size;
    },
  };
}

export type LoginThrottle = ReturnType<typeof createLoginThrottle>;

/** The one throttle the app uses. */
export const loginThrottle = createLoginThrottle();

/**
 * The client's IP as the proxy reports it: the first X-Forwarded-For entry,
 * then X-Real-IP. A client can fake these, which is why the throttle also
 * counts per username.
 */
export function clientIp(headers: Pick<Headers, "get">): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

export function retryMessage(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / MINUTE));
  return `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
