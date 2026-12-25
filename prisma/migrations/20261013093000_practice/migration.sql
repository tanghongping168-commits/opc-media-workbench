-- CreateTable
CREATE TABLE "PracticeQuestion" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "tags" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'active',
    "issue" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PracticeQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PracticeQuestionVersion" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "sources" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PracticeQuestionVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PracticeAttempt" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "response" JSONB,
    "confidence" TEXT,
    "score" INTEGER,
    "gradeSource" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "abandonedAt" TIMESTAMP(3),

    CONSTRAINT "PracticeAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PracticeGrade" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "feedback" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "jobRunId" TEXT,
    "provider" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PracticeGrade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WrongItem" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "reason" TEXT NOT NULL,
    "lastAttemptId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WrongItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PracticeReview" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PracticeReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PracticeQuestion_ownerId_status_updatedAt_idx" ON "PracticeQuestion"("ownerId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PracticeQuestionVersion_questionId_version_key" ON "PracticeQuestionVersion"("questionId", "version");

-- CreateIndex
CREATE INDEX "PracticeAttempt_ownerId_questionId_createdAt_idx" ON "PracticeAttempt"("ownerId", "questionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PracticeGrade_jobRunId_key" ON "PracticeGrade"("jobRunId");

-- CreateIndex
CREATE INDEX "PracticeGrade_attemptId_createdAt_idx" ON "PracticeGrade"("attemptId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WrongItem_questionId_key" ON "WrongItem"("questionId");

-- CreateIndex
CREATE INDEX "WrongItem_ownerId_status_updatedAt_idx" ON "WrongItem"("ownerId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PracticeReview_attemptId_key" ON "PracticeReview"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "PracticeReview_cardId_key" ON "PracticeReview"("cardId");

-- AddForeignKey
ALTER TABLE "PracticeQuestionVersion" ADD CONSTRAINT "PracticeQuestionVersion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "PracticeQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeAttempt" ADD CONSTRAINT "PracticeAttempt_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "PracticeQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeAttempt" ADD CONSTRAINT "PracticeAttempt_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "PracticeQuestionVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeGrade" ADD CONSTRAINT "PracticeGrade_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "PracticeAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WrongItem" ADD CONSTRAINT "WrongItem_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "PracticeQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeReview" ADD CONSTRAINT "PracticeReview_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "PracticeAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
