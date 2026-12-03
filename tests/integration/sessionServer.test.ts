import { eq } from "drizzle-orm";
import { db } from "@/server/db/drizzle";
import { sessions } from "@/server/db/schema";
import {
  hashSessionToken,
  SESSION_IDLE_MS,
  sessionServerService,
} from "@/server/services/sessionServer.service";
import { userServerService } from "@/server/services/userServer.service";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetDatabase, setupDatabase } from "../setup";
import { createUser, users as userFixtures } from "../utils/fixtures";

const DAY = 24 * 60 * 60 * 1000;

let userId: number;

const sessionRows = () => db.select().from(sessions).where(eq(sessions.userId, userId));

beforeAll(async () => {
  await setupDatabase();
});

beforeEach(async () => {
  await resetDatabase();
  userId = (await createUser(0)).id;
});

describe("sessionServerService (Integration)", () => {
  it("signs a user in with a token that only exists as a hash in the database", async () => {
    // Act
    const token = await sessionServerService.create(userId);

    // Assert
    const rows = await sessionRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashSessionToken(token));
    expect(rows[0].tokenHash).not.toBe(token);
    expect(await sessionServerService.validate(token)).toMatchObject({
      id: userId,
      username: userFixtures[0].username,
    });
  });

  it("rejects a token it never issued", async () => {
    await sessionServerService.create(userId);

    expect(await sessionServerService.validate("made-up-token")).toBeNull();
  });

  it("ends the session on delete, so a copied cookie stops working after logout", async () => {
    // Arrange
    const token = await sessionServerService.create(userId);

    // Act
    await sessionServerService.delete(token);

    // Assert
    expect(await sessionServerService.validate(token)).toBeNull();
    expect(await sessionRows()).toHaveLength(0);
  });

  it("rejects and removes an expired session", async () => {
    // Arrange
    const token = await sessionServerService.create(userId);
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.tokenHash, hashSessionToken(token)));

    // Act
    const user = await sessionServerService.validate(token);

    // Assert
    expect(user).toBeNull();
    expect(await sessionRows()).toHaveLength(0);
  });

  it("pushes the expiry forward when a session is used", async () => {
    // Arrange
    const token = await sessionServerService.create(userId);
    const soon = new Date(Date.now() + DAY);
    await db
      .update(sessions)
      .set({ expiresAt: soon })
      .where(eq(sessions.tokenHash, hashSessionToken(token)));

    // Act
    await sessionServerService.validate(token);

    // Assert
    const [renewed] = await sessionRows();
    expect(renewed.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_IDLE_MS - DAY);
  });

  it("clears the user's expired sessions when they sign in again, so the table doesn't grow forever", async () => {
    // Arrange
    const old = await sessionServerService.create(userId);
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.tokenHash, hashSessionToken(old)));

    // Act
    const fresh = await sessionServerService.create(userId);

    // Assert
    const rows = await sessionRows();
    expect(rows.map((r) => r.tokenHash)).toEqual([hashSessionToken(fresh)]);
  });

  it("revokes every session of a user except the one asked to keep", async () => {
    // Arrange
    const kept = await sessionServerService.create(userId);
    const other = await sessionServerService.create(userId);
    const someoneElse = await sessionServerService.create((await createUser(1)).id);

    // Act
    await sessionServerService.revokeForUser(userId, kept);

    // Assert
    expect(await sessionServerService.validate(kept)).not.toBeNull();
    expect(await sessionServerService.validate(other)).toBeNull();
    expect(await sessionServerService.validate(someoneElse)).not.toBeNull();
  });
});

describe("user changes end sessions (Integration)", () => {
  it("signs a user out everywhere when they are deactivated", async () => {
    // Arrange
    const token = await sessionServerService.create(userId);

    // Act
    await userServerService.update(userId, { isActive: false });

    // Assert
    expect(await sessionRows()).toHaveLength(0);
    // Reactivating doesn't bring old sessions back.
    await userServerService.update(userId, { isActive: true });
    expect(await sessionServerService.validate(token)).toBeNull();
  });

  it("keeps sessions when an update doesn't change the active status", async () => {
    // Arrange
    const token = await sessionServerService.create(userId);

    // Act
    await userServerService.update(userId, { name: "Renamed", isActive: true });

    // Assert
    expect(await sessionServerService.validate(token)).toMatchObject({ name: "Renamed" });
  });

  it("signs a user out everywhere when they are deleted", async () => {
    // Arrange
    await sessionServerService.create(userId);

    // Act
    await userServerService.delete(userId);

    // Assert
    expect(await sessionRows()).toHaveLength(0);
  });

  it("keeps only the current session when users change their own password", async () => {
    // Arrange
    const current = await sessionServerService.create(userId);
    const otherDevice = await sessionServerService.create(userId);

    // Act
    await userServerService.changePassword(
      userId,
      "BrandNewPassword456!",
      userFixtures[0].password,
      false,
      current,
    );

    // Assert
    expect(await sessionServerService.validate(current)).not.toBeNull();
    expect(await sessionServerService.validate(otherDevice)).toBeNull();
  });

  it("ends all of a user's sessions when an admin resets their password", async () => {
    // Arrange
    await sessionServerService.create(userId);
    await sessionServerService.create(userId);

    // Act
    await userServerService.changePassword(userId, "BrandNewPassword456!", undefined, true);

    // Assert
    expect(await sessionRows()).toHaveLength(0);
  });

  it("leaves sessions alone when the current password is wrong", async () => {
    // Arrange
    const token = await sessionServerService.create(userId);

    // Act
    await expect(
      userServerService.changePassword(userId, "BrandNewPassword456!", "wrong-password"),
    ).rejects.toThrow();

    // Assert
    expect(await sessionServerService.validate(token)).not.toBeNull();
  });
});
