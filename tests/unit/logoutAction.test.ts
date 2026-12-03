import { describe, expect, it, vi, beforeEach } from "vitest";
import { logoutAction } from "@/server/actions/auth.actions";
import * as sessionModule from "@/server/auth/session";

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof sessionModule>();
  return {
    ...actual,
    endSession: vi.fn(),
  };
});

describe("logoutAction (Unit)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ends the current session and returns success: true", async () => {
    // Arrange
    vi.mocked(sessionModule.endSession).mockResolvedValue(undefined);

    // Act
    const result = await logoutAction();

    // Assert
    expect(sessionModule.endSession).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true });
  });

  it("returns success: false with the message when ending the session fails", async () => {
    // Arrange
    vi.mocked(sessionModule.endSession).mockRejectedValue(new Error("Database unavailable"));

    // Act
    const result = await logoutAction();

    // Assert
    expect(sessionModule.endSession).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: false, error: "Database unavailable" });
  });
});
