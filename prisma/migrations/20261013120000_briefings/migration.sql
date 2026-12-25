-- CreateTable
CREATE TABLE "BriefingProfile" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "scheduled" BOOLEAN NOT NULL DEFAULT false,
    "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastViewedThrough" TIMESTAMP(3),
    "lastViewedItemId" TEXT NOT NULL DEFAULT '',
    "lastViewedRevision" INTEGER,
    "lastScheduleError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BriefingProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Briefing" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "configRevision" INTEGER NOT NULL,
    "periodKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "jobRunId" TEXT NOT NULL,
    "inputSnapshot" JSONB NOT NULL,
    "output" JSONB,
    "contentState" TEXT NOT NULL DEFAULT 'pending',
    "viewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Briefing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "href" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "ownerId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("ownerId","category")
);

-- CreateIndex
CREATE INDEX "BriefingProfile_ownerId_archivedAt_updatedAt_idx" ON "BriefingProfile"("ownerId", "archivedAt", "updatedAt");

-- CreateIndex
CREATE INDEX "BriefingProfile_scheduled_nextCheckAt_idx" ON "BriefingProfile"("scheduled", "nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "Briefing_jobRunId_key" ON "Briefing"("jobRunId");

-- CreateIndex
CREATE INDEX "Briefing_ownerId_createdAt_id_idx" ON "Briefing"("ownerId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Briefing_profileId_configRevision_periodKey_version_key" ON "Briefing"("profileId", "configRevision", "periodKey", "version");

-- CreateIndex
CREATE INDEX "Notification_ownerId_readAt_createdAt_idx" ON "Notification"("ownerId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_ownerId_category_entityId_key" ON "Notification"("ownerId", "category", "entityId");

-- AddForeignKey
ALTER TABLE "Briefing" ADD CONSTRAINT "Briefing_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "BriefingProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
