ALTER TABLE "ProviderConfig"
  ADD COLUMN "providerKind" TEXT NOT NULL DEFAULT 'compatible',
  ADD COLUMN "configRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "tokenField" TEXT NOT NULL DEFAULT 'max_tokens',
  ADD COLUMN "responseMode" TEXT NOT NULL DEFAULT 'json_object',
  ADD COLUMN "thinkingMode" TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN "requestTimeoutSec" INTEGER NOT NULL DEFAULT 120,
  ADD COLUMN "lastCheckedAt" TIMESTAMP(3),
  ADD COLUMN "lastCheckStatus" TEXT NOT NULL DEFAULT 'unchecked',
  ADD COLUMN "lastCheckError" TEXT;
