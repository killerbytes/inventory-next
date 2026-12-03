-- Adds database sessions (replaces the signed-cookie sessions).
-- Run once against each database (production, staging, local dev, local inventory_test_db)
-- BEFORE deploying the code that uses it. Safe to run twice.
-- Everyone has to sign in again after the deploy: old cookies are no longer accepted.

BEGIN;

CREATE TABLE IF NOT EXISTS public."Sessions" (
    "tokenHash" character varying(64) NOT NULL,
    "userId" integer NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    CONSTRAINT "Sessions_pkey" PRIMARY KEY ("tokenHash"),
    CONSTRAINT "Sessions_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES public."Users"(id) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "Sessions_userId_idx" ON public."Sessions" USING btree ("userId");

COMMIT;
