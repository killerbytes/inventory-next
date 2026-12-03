import { describe, expect, it } from "vitest";
import {
  evaluateSession,
  hashSessionToken,
  newSessionToken,
  SESSION_IDLE_MS,
  SESSION_MAX_AGE_MS,
  SESSION_RENEW_AFTER_MS,
  type SessionRow,
} from "@/server/services/sessionServer.service";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = new Date("2026-12-03T08:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const ahead = (ms: number) => new Date(now.getTime() + ms);

const activeUser = {
  id: 7,
  name: "Maria",
  username: "maria",
  role: "CASHIER",
  isActive: true,
  deletedAt: null,
};

const row = (overrides: Partial<SessionRow> = {}): SessionRow => ({
  createdAt: ago(HOUR),
  expiresAt: ahead(SESSION_IDLE_MS - HOUR),
  user: activeUser,
  ...overrides,
});

describe("session tokens", () => {
  it("are random and long enough that they can't be guessed", () => {
    const a = newSessionToken();
    const b = newSessionToken();

    expect(a).not.toBe(b);
    // 32 random bytes as base64url
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("are stored only as a SHA-256 hash, so a leaked Sessions table can't be used to sign in", () => {
    const token = newSessionToken();
    const hash = hashSessionToken(token);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashSessionToken(token)).toBe(hash);
  });
});

describe("evaluateSession", () => {
  it("returns the user with name and role from the database row", () => {
    const result = evaluateSession(row(), now);

    expect(result?.user).toEqual({ id: 7, name: "Maria", username: "maria", role: "CASHIER" });
  });

  it("treats a missing role as USER", () => {
    const result = evaluateSession(row({ user: { ...activeUser, role: null } }), now);

    expect(result?.user.role).toBe("USER");
  });

  it("rejects an unknown token", () => {
    expect(evaluateSession(undefined, now)).toBeNull();
  });

  it("rejects a session past its expiry", () => {
    expect(evaluateSession(row({ expiresAt: now }), now)).toBeNull();
    expect(evaluateSession(row({ expiresAt: ago(1) }), now)).toBeNull();
  });

  it("rejects a session older than the 30-day limit even if it was used recently", () => {
    const result = evaluateSession(
      row({ createdAt: ago(SESSION_MAX_AGE_MS), expiresAt: ahead(DAY) }),
      now,
    );

    expect(result).toBeNull();
  });

  it.each([
    ["deactivated", { isActive: false }],
    ["deleted", { deletedAt: ago(DAY) }],
  ])("rejects the session of a %s user", (_label, change) => {
    expect(evaluateSession(row({ user: { ...activeUser, ...change } }), now)).toBeNull();
  });

  it("doesn't renew a session that was renewed less than a day ago, so most requests don't write", () => {
    const result = evaluateSession(
      row({ expiresAt: ahead(SESSION_IDLE_MS - SESSION_RENEW_AFTER_MS + HOUR) }),
      now,
    );

    expect(result?.renewUntil).toBeNull();
  });

  it("extends a session in use by the idle period", () => {
    const result = evaluateSession(row({ expiresAt: ahead(DAY) }), now);

    expect(result?.renewUntil).toEqual(ahead(SESSION_IDLE_MS));
  });

  it("never extends a session past 30 days from sign-in", () => {
    const createdAt = ago(SESSION_MAX_AGE_MS - 2 * DAY);
    const result = evaluateSession(row({ createdAt, expiresAt: ahead(HOUR) }), now);

    expect(result?.renewUntil).toEqual(new Date(createdAt.getTime() + SESSION_MAX_AGE_MS));
  });
});
