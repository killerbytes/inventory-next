import { cookies } from "next/headers";
import { cache } from "react";
import "server-only";
import {
  SESSION_MAX_AGE_MS,
  sessionServerService,
  type SessionUser,
} from "@/server/services/sessionServer.service";

export type { SessionUser };

export const SESSION_COOKIE_NAME = "auth_session";

let activeTestSession: SessionUser | null = null;

/**
 * Sets an in-memory session user for testing environments where HTTP headers are decoupled.
 */
export function setTestSession(user: SessionUser | null): void {
  activeTestSession = user;
}

/**
 * The session token from the request's cookie, or null outside a request.
 * A password change passes it on so the current browser stays signed in.
 */
export async function getSessionToken(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    return cookieStore.get(SESSION_COOKIE_NAME)?.value || null;
  } catch {
    return null;
  }
}

/**
 * The signed-in user, checked against the Sessions table on every request.
 * Memoized per request so a page plus its actions cost a single lookup.
 */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  if (activeTestSession) {
    return activeTestSession;
  }

  const token = await getSessionToken();
  if (!token) return null;
  return sessionServerService.validate(token);
});

/**
 * Signs the user in on this browser. The cookie lasts as long as a session
 * can; the Sessions row decides when it actually ends.
 */
export async function startSession(userId: number): Promise<void> {
  const token = await sessionServerService.create(userId);
  try {
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_MS / 1000,
    });
  } catch {
    // Outside a request (scripts, tests) there is no cookie to set.
  }
}

/**
 * Signs this browser out: deletes its Sessions row, so a copy of the cookie
 * stops working too, then clears the cookie.
 */
export async function endSession(): Promise<void> {
  const token = await getSessionToken();
  if (token) await sessionServerService.delete(token);
  try {
    const cookieStore = await cookies();
    cookieStore.delete(SESSION_COOKIE_NAME);
  } catch {
    // Outside a request there is no cookie to clear.
  }
}
