ALTER TABLE "VideoCategory" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
WITH ordered AS (
  SELECT "id", row_number() OVER (PARTITION BY "ownerId" ORDER BY "createdAt", "name")::integer AS ordinal
  FROM "VideoCategory"
) UPDATE "VideoCategory" SET "position" = ordered.ordinal FROM ordered WHERE "VideoCategory"."id" = ordered."id";
