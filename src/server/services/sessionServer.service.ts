import crypto from "crypto";
import { and, eq, lt, ne } from "drizzle-orm";
import "server-only";
import { db } from "@/server/db/drizzle";
import { sessions, users } from "@/server/db/schema";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A session unused for this long ends. Using it pushes the end forward. */
export const SESSION_IDLE_MS = 7 * DAY_MS;
/** A session never lasts longer than this from sign-in, however often it's used. */
export const SESSION_MAX_AGE_MS = 30 * DAY_MS;
/** The expiry is moved forward at most once a day, so most requests only read. */
export const SESSION_RENEW_AFTER_MS = DAY_MS;

/** Real tokens are 43 characters; anything far longer is junk and skips the lookup. */
const MAX_TOKEN_LENGTH = 128;

export interface SessionUser {
  id: number;
  name: string;
  username: string;
  role: string;
}

/** A session joined with the user fields that decide whether it's still valid. */
export interface SessionRow {
  createdAt: Date;
  expiresAt: Date;
  user: {
    id: number;
    name: string;
    username: string;
    role: string | null;
    isActive: boolean | null;
    deletedAt: Date | null;
  };
}

/** `db` itself or the `tx` of a `db.transaction`; only deletes are needed. */
type Executor = Pick<typeof db, "delete">;

export function newSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Decides whether a session row still signs its user in, and whether its
 * expiry should move forward. Name and role come from the user row, so
 * changes apply on the next request.
 */
export function evaluateSession(
  row: SessionRow | undefined,
  now: Date,
): { user: SessionUser; renewUntil: Date | null } | null {
  if (!row) return null;

  const t = now.getTime();
  const hardLimit = row.createdAt.getTime() + SESSION_MAX_AGE_MS;
  if (row.expiresAt.getTime() <= t || hardLimit <= t) return null;
  if (row.user.deletedAt || !row.user.isActive) return null;

  const renewTo = Math.min(t + SESSION_IDLE_MS, hardLimit);
  const shouldRenew = renewTo - row.expiresAt.getTime() >= SESSION_RENEW_AFTER_MS;

  return {
    user: {
      id: row.user.id,
      name: row.user.name,
      username: row.user.username,
      role: row.user.role || "USER",
    },
    renewUntil: shouldRenew ? new Date(renewTo) : null,
  };
}

export const sessionServerService = {
  /**
   * Starts a session and returns the token for the cookie. The user's expired
   * sessions are removed at the same time, which keeps the table small without
   * a cleanup job.
   */
  create: async (userId: number, now: Date = new Date()): Promise<string> => {
    const token = newSessionToken();
    await db.transaction(async (tx) => {
      await tx
        .delete(sessions)
        .where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)));
      await tx.insert(sessions).values({
        tokenHash: hashSessionToken(token),
        userId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + SESSION_IDLE_MS),
      });
    });
    return token;
  },

  /**
   * The user a token signs in, or null. A session that is no longer valid is
   * deleted, so it can't come back if its user is reactivated.
   */
  validate: async (token: string, now: Date = new Date()): Promise<SessionUser | null> => {
    if (!token || token.length > MAX_TOKEN_LENGTH) return null;

    const tokenHash = hashSessionToken(token);
    const [row] = await db
      .select({
        createdAt: sessions.createdAt,
        expiresAt: sessions.expiresAt,
        user: {
          id: users.id,
          name: users.name,
          username: users.username,
          role: users.role,
          isActive: users.isActive,
          deletedAt: users.deletedAt,
        },
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);

    const result = evaluateSession(row, now);
    if (!result) {
      if (row) await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
      return null;
    }

    if (result.renewUntil) {
      await db
        .update(sessions)
        .set({ expiresAt: result.renewUntil })
        .where(eq(sessions.tokenHash, tokenHash));
    }
    return result.user;
  },

  /** Ends the session for this token (logout). */
  delete: async (token: string): Promise<void> => {
    if (!token || token.length > MAX_TOKEN_LENGTH) return;
    await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
  },

  /**
   * Ends every session the user has, on every device, except the one for
   * `keepToken` when given. Pass `tx` to make it part of a caller's transaction.
   */
  revokeForUser: async (
    userId: number,
    keepToken?: string | null,
    tx: Executor = db,
  ): Promise<void> => {
    const ofUser = eq(sessions.userId, userId);
    await tx
      .delete(sessions)
      .where(keepToken ? and(ofUser, ne(sessions.tokenHash, hashSessionToken(keepToken))) : ofUser);
  },
};
