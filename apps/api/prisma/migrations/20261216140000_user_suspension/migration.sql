-- Suspensión o bloqueo por moderación (NULL = cuenta activa).
ALTER TABLE "users" ADD COLUMN "suspendedUntil" TIMESTAMP(3);
