import {
  clientIp,
  createLoginThrottle,
  retryMessage,
} from "@/server/auth/loginThrottle";
import { describe, expect, it } from "vitest";

const MINUTE = 60_000;

/** A throttle on a clock the test moves by hand. */
function setup(options: Parameters<typeof createLoginThrottle>[0] = {}) {
  let t = 1_000_000;
  const throttle = createLoginThrottle({ now: () => t, ...options });
  const fail = (times: number, user = "admin", ip = "1.1.1.1") => {
    for (let i = 0; i < times; i++) throttle.begin(user, ip);
  };
  /** A login whose password matched: counted up front like any attempt, then refunded. */
  const succeed = (user = "admin", ip = "1.1.1.1") => {
    throttle.begin(user, ip);
    throttle.recordSuccess(user, ip);
  };
  const advance = (ms: number) => {
    t += ms;
  };
  return { throttle, fail, succeed, advance };
}

describe("loginThrottle", () => {
  it("allows 4 failures from one IP without locking", () => {
    const { throttle, fail } = setup();
    fail(4);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("locks the username on that IP for 15 minutes at the 5th failure", () => {
    const { throttle, fail } = setup();
    fail(5);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(15 * MINUTE);
  });

  it("lets the username try again once the lock has passed", () => {
    const { throttle, fail, advance } = setup();
    fail(5);
    advance(15 * MINUTE);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("starts counting again after a lock ends, instead of locking on the next failure", () => {
    const { throttle, fail, advance } = setup();
    fail(5);
    advance(15 * MINUTE);
    fail(1);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("forgets failures older than the 15-minute window", () => {
    const { throttle, fail, advance } = setup();
    fail(4);
    advance(15 * MINUTE);
    fail(1);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("doesn't lock the real user out from another IP after 5 failures elsewhere", () => {
    const { throttle, fail } = setup();
    fail(5, "admin", "6.6.6.6");
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("locks the username everywhere after 20 failures spread across IPs, since IPs can be faked", () => {
    const { throttle, fail } = setup();
    for (let i = 0; i < 20; i++) fail(1, "admin", `10.0.0.${i}`);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(15 * MINUTE);
  });

  it("clears that IP's failures after a successful login", () => {
    const { throttle, fail, succeed } = setup();
    fail(4);
    succeed();
    fail(4);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("keeps the username-wide count after a success, so one login doesn't reset guessing from many IPs", () => {
    const { throttle, fail, succeed } = setup();
    for (let i = 0; i < 19; i++) fail(1, "admin", `10.0.0.${i}`);
    succeed();
    fail(1, "admin", "10.0.1.1");
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBeGreaterThan(0);
  });

  it("counts usernames regardless of case and surrounding spaces", () => {
    const { throttle, fail } = setup();
    fail(3, "Admin");
    fail(2, " admin ");
    expect(throttle.retryAfterMs("ADMIN", "1.1.1.1")).toBeGreaterThan(0);
  });

  it("refuses the 6th of many parallel attempts, since each is counted before its password check finishes", () => {
    const { throttle } = setup();
    const waits = Array.from({ length: 10 }, () => throttle.begin("admin", "1.1.1.1"));
    expect(waits.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(waits.slice(5).every((w) => w > 0)).toBe(true);
  });

  it("doesn't count successful logins toward the username-wide lock", () => {
    const { throttle, succeed } = setup();
    for (let i = 0; i < 25; i++) succeed("admin", `10.0.0.${i}`);
    expect(throttle.retryAfterMs("admin", "1.1.1.1")).toBe(0);
  });

  it("lifts the username lock when the attempt that reached it turns out to be the right password", () => {
    const { throttle, fail } = setup();
    for (let i = 0; i < 19; i++) fail(1, "admin", `10.0.0.${i}`);
    throttle.begin("admin", "1.1.1.1");
    throttle.recordSuccess("admin", "1.1.1.1");
    expect(throttle.retryAfterMs("admin", "2.2.2.2")).toBe(0);
  });

  it("keeps memory bounded when many usernames fail", () => {
    const { throttle, fail } = setup({ maxEntries: 50 });
    for (let i = 0; i < 200; i++) fail(1, `user${i}`);
    expect(throttle.size()).toBeLessThanOrEqual(50);
  });
});

describe("clientIp", () => {
  it.each([
    ["the first X-Forwarded-For entry", { "x-forwarded-for": "203.0.113.7, 10.0.0.1" }, "203.0.113.7"],
    ["X-Real-IP when there is no X-Forwarded-For", { "x-real-ip": "203.0.113.9" }, "203.0.113.9"],
    ["unknown when neither is sent", {}, "unknown"],
  ])("uses %s", (_label, headers, expected) => {
    expect(clientIp(new Headers(headers))).toBe(expected);
  });
});

describe("retryMessage", () => {
  it.each([
    [30_000, "1 minute"],
    [15 * MINUTE, "15 minutes"],
    [14 * MINUTE + 1, "15 minutes"],
  ])("rounds %i ms up to %s", (ms, text) => {
    expect(retryMessage(ms)).toContain(`Try again in ${text}.`);
  });
});
