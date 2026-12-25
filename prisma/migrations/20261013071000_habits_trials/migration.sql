-- CreateTable
CREATE TABLE "Habit" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "statusEvents" JSONB NOT NULL,

    CONSTRAINT "Habit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HabitPlan" (
    "id" TEXT NOT NULL,
    "habitId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveDate" TEXT NOT NULL,
    "minimumAction" TEXT NOT NULL,
    "weekdays" INTEGER[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HabitPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HabitRecord" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "habitId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "scheduled" BOOLEAN NOT NULL,
    "isBackfill" BOOLEAN NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HabitRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolTrial" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scenario" TEXT NOT NULL DEFAULT '',
    "systemRequirements" TEXT NOT NULL DEFAULT '',
    "alternatives" TEXT[],
    "question" TEXT NOT NULL DEFAULT '',
    "taskId" TEXT,
    "sourceItemId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lastRefreshAt" TIMESTAMP(3),
    "lastRefreshError" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ToolTrial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolMetadataSnapshot" (
    "id" TEXT NOT NULL,
    "trialId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "repositoryUrl" TEXT NOT NULL,
    "version" TEXT NOT NULL DEFAULT '',
    "commit" TEXT,
    "licenseName" TEXT NOT NULL DEFAULT '',
    "licenseUrl" TEXT,
    "maintenance" TEXT NOT NULL DEFAULT '',
    "origin" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pushedAt" TIMESTAMP(3),

    CONSTRAINT "ToolMetadataSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolDecision" (
    "id" TEXT NOT NULL,
    "trialId" TEXT NOT NULL,
    "trialRevision" INTEGER NOT NULL,
    "metadataSnapshotId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "outcomeSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ToolDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Habit_ownerId_status_createdAt_idx" ON "Habit"("ownerId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "HabitPlan_habitId_effectiveDate_version_idx" ON "HabitPlan"("habitId", "effectiveDate", "version");

-- CreateIndex
CREATE UNIQUE INDEX "HabitPlan_habitId_version_key" ON "HabitPlan"("habitId", "version");

-- CreateIndex
CREATE INDEX "HabitRecord_ownerId_date_idx" ON "HabitRecord"("ownerId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "HabitRecord_habitId_date_key" ON "HabitRecord"("habitId", "date");

-- CreateIndex
CREATE INDEX "ToolTrial_ownerId_archivedAt_updatedAt_idx" ON "ToolTrial"("ownerId", "archivedAt", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ToolMetadataSnapshot_trialId_versionNumber_key" ON "ToolMetadataSnapshot"("trialId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ToolDecision_trialId_trialRevision_key" ON "ToolDecision"("trialId", "trialRevision");

-- AddForeignKey
ALTER TABLE "HabitPlan" ADD CONSTRAINT "HabitPlan_habitId_fkey" FOREIGN KEY ("habitId") REFERENCES "Habit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HabitRecord" ADD CONSTRAINT "HabitRecord_habitId_fkey" FOREIGN KEY ("habitId") REFERENCES "Habit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HabitRecord" ADD CONSTRAINT "HabitRecord_planId_fkey" FOREIGN KEY ("planId") REFERENCES "HabitPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolTrial" ADD CONSTRAINT "ToolTrial_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolTrial" ADD CONSTRAINT "ToolTrial_sourceItemId_fkey" FOREIGN KEY ("sourceItemId") REFERENCES "ContentItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolMetadataSnapshot" ADD CONSTRAINT "ToolMetadataSnapshot_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES "ToolTrial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolDecision" ADD CONSTRAINT "ToolDecision_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES "ToolTrial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolDecision" ADD CONSTRAINT "ToolDecision_metadataSnapshotId_fkey" FOREIGN KEY ("metadataSnapshotId") REFERENCES "ToolMetadataSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
