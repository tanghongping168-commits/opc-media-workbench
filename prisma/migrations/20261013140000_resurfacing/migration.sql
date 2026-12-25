-- AlterTable
ALTER TABLE "KnowledgeNote" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ResurfacePreference" (
    "ownerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "maxItems" INTEGER NOT NULL DEFAULT 3,
    "minAgeDays" INTEGER NOT NULL DEFAULT 7,
    "cooldownDays" INTEGER NOT NULL DEFAULT 7,
    "goalId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ResurfacePreference_pkey" PRIMARY KEY ("ownerId")
);

-- CreateTable
CREATE TABLE "NoteRevisitState" (
    "noteId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "snoozeUntil" TIMESTAMP(3),
    "lastViewedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "NoteRevisitState_pkey" PRIMARY KEY ("noteId")
);

-- CreateTable
CREATE TABLE "ResurfaceBatch" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "preferences" JSONB NOT NULL,
    "context" JSONB NOT NULL,
    "ruleVersion" TEXT NOT NULL DEFAULT 'opc-resurface-v1',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResurfaceBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResurfaceSuggestion" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',

    CONSTRAINT "ResurfaceSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NoteRevisitState_ownerId_hidden_snoozeUntil_idx" ON "NoteRevisitState"("ownerId", "hidden", "snoozeUntil");

-- CreateIndex
CREATE UNIQUE INDEX "ResurfaceBatch_ownerId_dateKey_key" ON "ResurfaceBatch"("ownerId", "dateKey");

-- CreateIndex
CREATE INDEX "ResurfaceSuggestion_noteId_idx" ON "ResurfaceSuggestion"("noteId");

-- CreateIndex
CREATE UNIQUE INDEX "ResurfaceSuggestion_batchId_noteId_key" ON "ResurfaceSuggestion"("batchId", "noteId");

-- AddForeignKey
ALTER TABLE "NoteRevisitState" ADD CONSTRAINT "NoteRevisitState_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "KnowledgeNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResurfaceSuggestion" ADD CONSTRAINT "ResurfaceSuggestion_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ResurfaceBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
