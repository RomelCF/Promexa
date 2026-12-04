ALTER TABLE "notifications" ADD COLUMN "outboxEventId" TEXT;
CREATE UNIQUE INDEX "notifications_outboxEventId_key" ON "notifications"("outboxEventId");

CREATE TABLE "notification_outbox" (
    "id" TEXT NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "payload" JSONB NOT NULL,
    "context" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "lockedUntil" TIMESTAMPTZ(3),
    "processedAt" TIMESTAMPTZ(3),
    "lastError" VARCHAR(100),
    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notification_outbox_processedAt_availableAt_createdAt_idx"
    ON "notification_outbox"("processedAt", "availableAt", "createdAt");
