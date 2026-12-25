CREATE TABLE "VideoCategory" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VideoCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VideoCategory_ownerId_name_key" ON "VideoCategory"("ownerId", "name");

-- Preserve existing user classifications, including categories with paused creators.
INSERT INTO "VideoCategory" ("id", "ownerId", "name")
SELECT 'legacy_' || md5("ownerId" || ':' || "folder"), "ownerId", "folder"
FROM "Source" WHERE "type" IN ('bilibili', 'douyin') GROUP BY "ownerId", "folder";
