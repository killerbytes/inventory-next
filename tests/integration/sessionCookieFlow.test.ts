import { loginAction, logoutAction } from "@/server/actions/auth.actions";
import { changePasswordAction, updateUserAction } from "@/server/actions/user.actions";
import { loginThrottle } from "@/server/auth/loginThrottle";
import { getSession, SESSION_COOKIE_NAME } from "@/server/auth/session";
import { sessionServerService } from "@/server/services/sessionServer.service";
import { userServerService } from "@/server/services/userServer.service";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDatabase, setupDatabase } from "../setup";

/** Stands in for the browser's cookie jar between requests. Hoisted because vi.mock is. */
const jar = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const password = "ValidPassword123!";

const signIn = async (username: string) => {
  const result = await loginAction({ username, password });
  expect(result.success).toBe(true);
  return jar.get(SESSION_COOKIE_NAME)!;
};

beforeAll(async () => {
  await setupDatabase();
});

beforeEach(async () => {
  await resetDatabase();
  jar.clear();
  loginThrottle.reset();
  await userServerService.create({
    name: "Store Admin",
    username: "admin",
    email: "admin@example.com",
    password,
    confirmPassword: password,
    isActive: true,
    role: "ADMIN",
  });
  await userServerService.create({
    name: "Counter Staff",
    username: "cashier",
    email: "cashier@example.com",
    password,
    confirmPassword: password,
    isActive: true,
    role: "CASHIER",
  });
});

describe("session cookie flow (Integration)", () => {
  it("sets a session cookie on login that identifies the user on later requests", async () => {
    // Act
    const token = await signIn("cashier");

    // Assert
    expect(token).toBeTruthy();
    expect(await getSession()).toMatchObject({ username: "cashier", role: "CASHIER" });
  });

  it("makes a copied cookie useless after logout", async () => {
    // Arrange
    const stolen = await signIn("cashier");

    // Act
    const result = await logoutAction();

    // Assert
    expect(result).toEqual({ success: true });
    expect(jar.has(SESSION_COOKIE_NAME)).toBe(false);
    jar.set(SESSION_COOKIE_NAME, stolen);
    expect(await getSession()).toBeNull();
  });

  it("keeps you signed in after changing your own password but signs out your other devices", async () => {
    // Arrange
    const cashier = await getUserId("cashier");
    const otherDevice = await sessionServerService.create(cashier);
    await signIn("cashier");

    // Act
    const result = await changePasswordAction({
      oldPassword: password,
      newPassword: "BrandNewPassword456!",
    });

    // Assert
    expect(result.success).toBe(true);
    expect(await getSession()).toMatchObject({ username: "cashier" });
    expect(await sessionServerService.validate(otherDevice)).toBeNull();
  });

  it("signs a deactivated user out on their next request", async () => {
    // Arrange
    const cashierCookie = await signIn("cashier");
    await signIn("admin");

    // Act
    const result = await updateUserAction(await getUserId("cashier"), { isActive: false });

    // Assert
    expect(result.success).toBe(true);
    jar.set(SESSION_COOKIE_NAME, cashierCookie);
    expect(await getSession()).toBeNull();
  });

  it("ignores a cookie left over from the old signed-token sessions", async () => {
    // Arrange: the format used before database sessions
    jar.set(SESSION_COOKIE_NAME, "eyJpZCI6MX0.0123456789abcdef");

    // Act & Assert
    expect(await getSession()).toBeNull();
  });
});

async function getUserId(username: string): Promise<number> {
  const all = await userServerService.getAll();
  return all.find((u) => u.username === username)!.id;
}
