ALTER TABLE "Source" ADD COLUMN "historyDays" INTEGER NOT NULL DEFAULT 365;
ALTER TABLE "ContentItem" ADD COLUMN "expiredAt" TIMESTAMP(3);
CREATE INDEX "ContentItem_ownerId_expiredAt_publishedAt_idx" ON "ContentItem"("ownerId", "expiredAt", "publishedAt");
