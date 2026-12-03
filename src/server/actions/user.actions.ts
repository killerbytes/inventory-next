"use server";

import { hasPermission, PERMISSIONS } from "@/lib/rbac";
import {
  ChangePasswordActionInput,
  ChangePasswordActionSchema,
  UserInput,
  UserInputSchema,
  UserUpdateInput,
  UserUpdateSchema,
} from "@/schemas";
import { getSessionToken } from "@/server/auth/session";
import { userServerService } from "@/server/services";
import { revalidatePath } from "next/cache";
import { createProtectedAction } from "./safeAction";

export const createUserAction = createProtectedAction({
  permission: PERMISSIONS.MANAGE_USERS,
  schema: UserInputSchema,
  handler: async (_ctx, input: UserInput) => {
    const result = await userServerService.create(input);
    revalidatePath("/users");
    return result ? JSON.parse(JSON.stringify(result)) : null;
  },
});

export const updateUserAction = createProtectedAction({
  permission: PERMISSIONS.MANAGE_USERS,
  schema: UserUpdateSchema,
  handler: async (_ctx, id: number, input: UserUpdateInput) => {
    const result = await userServerService.update(id, input);
    revalidatePath("/users");
    return result ? JSON.parse(JSON.stringify(result)) : null;
  },
});

/**
 * Any signed-in user may change their own password (old password required);
 * changing someone else's requires MANAGE_USERS. Not gated by a single
 * permission, so the self/admin check lives in the handler.
 */
export const changePasswordAction = createProtectedAction({
  schema: ChangePasswordActionSchema,
  handler: async ({ user: session }, data: ChangePasswordActionInput) => {
    const targetUserId = data.userId || session.id;
    const isSelf = targetUserId === session.id;
    const isAdmin = hasPermission(session.role, PERMISSIONS.MANAGE_USERS);

    if (!isSelf && !isAdmin) {
      throw new Error(
        "Forbidden: You do not have permission to change another user's password",
      );
    }

    // Every other session of the target user ends. Changing your own password
    // keeps this browser signed in.
    return await userServerService.changePassword(
      targetUserId,
      data.newPassword,
      data.oldPassword,
      isAdmin && !isSelf,
      isSelf ? await getSessionToken() : null,
    );
  },
});
