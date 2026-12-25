CREATE TABLE "NoteCitation" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "spanId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NoteCitation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NoteCitation_noteId_spanId_key" ON "NoteCitation"("noteId", "spanId");
ALTER TABLE "NoteCitation" ADD CONSTRAINT "NoteCitation_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "KnowledgeNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NoteCitation" ADD CONSTRAINT "NoteCitation_spanId_fkey" FOREIGN KEY ("spanId") REFERENCES "SourceSpan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
