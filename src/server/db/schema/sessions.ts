import { foreignKey, index, integer, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * One row per signed-in browser. The cookie holds a random token; only its
 * SHA-256 hash is stored, so a copy of this table can't be used to sign in.
 * Deleting a row signs that browser out.
 */
export const sessions = pgTable(
  "Sessions",
  {
    tokenHash: varchar("tokenHash", { length: 64 }).primaryKey(),
    userId: integer("userId").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().$defaultFn(() => new Date()),
    expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("Sessions_userId_idx").on(table.userId),
    foreignKey({ name: "Sessions_userId_fkey", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("cascade"),
  ],
);
