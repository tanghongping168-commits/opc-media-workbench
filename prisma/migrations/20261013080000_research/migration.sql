-- CreateTable
CREATE TABLE "ResearchNotebook" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "criteria" TEXT NOT NULL DEFAULT '',
    "matrix" JSONB NOT NULL DEFAULT '[]',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResearchNotebook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchSource" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchReport" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "citations" JSONB NOT NULL,
    "inputSnapshot" JSONB NOT NULL,
    "origin" TEXT NOT NULL,
    "runId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchRun" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "jobRunId" TEXT NOT NULL,
    "inputSnapshot" JSONB NOT NULL,
    "output" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchMessage" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "runId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchTask" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResearchNotebook_ownerId_archivedAt_updatedAt_idx" ON "ResearchNotebook"("ownerId", "archivedAt", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchSource_notebookId_sourceKey_key" ON "ResearchSource"("notebookId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchReport_notebookId_versionNumber_key" ON "ResearchReport"("notebookId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchRun_jobRunId_key" ON "ResearchRun"("jobRunId");

-- CreateIndex
CREATE INDEX "ResearchRun_notebookId_createdAt_idx" ON "ResearchRun"("notebookId", "createdAt");

-- CreateIndex
CREATE INDEX "ResearchMessage_notebookId_createdAt_id_idx" ON "ResearchMessage"("notebookId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchTask_taskId_key" ON "ResearchTask"("taskId");

-- CreateIndex
CREATE INDEX "ResearchTask_notebookId_createdAt_idx" ON "ResearchTask"("notebookId", "createdAt");

-- AddForeignKey
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "ResearchNotebook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchReport" ADD CONSTRAINT "ResearchReport_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "ResearchNotebook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchRun" ADD CONSTRAINT "ResearchRun_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "ResearchNotebook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchMessage" ADD CONSTRAINT "ResearchMessage_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "ResearchNotebook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchMessage" ADD CONSTRAINT "ResearchMessage_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ResearchRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchTask" ADD CONSTRAINT "ResearchTask_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "ResearchNotebook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchTask" ADD CONSTRAINT "ResearchTask_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ResearchReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
