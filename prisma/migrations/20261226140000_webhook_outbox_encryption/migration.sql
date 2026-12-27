-- Add encrypted webhook secret sentinel, durable outbox, and stable
-- per-endpoint delivery ids.

ALTER TABLE "webhook_endpoints"
ADD COLUMN "secretEncrypted" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "outbox_events" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "webhook_deliveries"
ADD COLUMN "outboxEventId" TEXT;

CREATE UNIQUE INDEX "webhook_deliveries_endpointId_outboxEventId_key"
ON "webhook_deliveries"("endpointId", "outboxEventId");

CREATE INDEX "webhook_deliveries_outboxEventId_idx"
ON "webhook_deliveries"("outboxEventId");

CREATE INDEX "outbox_events_processedAt_createdAt_idx"
ON "outbox_events"("processedAt", "createdAt");

CREATE INDEX "outbox_events_organizationId_createdAt_idx"
ON "outbox_events"("organizationId", "createdAt");

ALTER TABLE "outbox_events"
ADD CONSTRAINT "outbox_events_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "organizations"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "webhook_deliveries"
ADD CONSTRAINT "webhook_deliveries_outboxEventId_fkey"
FOREIGN KEY ("outboxEventId") REFERENCES "outbox_events"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
