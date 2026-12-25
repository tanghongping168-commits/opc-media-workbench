ALTER TABLE "ContentItem" ADD COLUMN "libraryAt" TIMESTAMP(3);

CREATE TABLE "LibraryExcerpt" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "blockId" TEXT,
    "seconds" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LibraryExcerpt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LibraryExcerpt_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ContentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ContentItem_ownerId_libraryAt_id_idx" ON "ContentItem"("ownerId", "libraryAt", "id");
CREATE UNIQUE INDEX "LibraryExcerpt_ownerId_fingerprint_key" ON "LibraryExcerpt"("ownerId", "fingerprint");
CREATE INDEX "LibraryExcerpt_ownerId_topic_createdAt_id_idx" ON "LibraryExcerpt"("ownerId", "topic", "createdAt", "id");
CREATE INDEX "LibraryExcerpt_versionId_idx" ON "LibraryExcerpt"("versionId");
