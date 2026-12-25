-- Scope is part of immutable text identity: identical excerpts and full texts remain distinguishable.
DROP INDEX "ContentVersion_itemId_textHash_normalizerVersion_key";
CREATE UNIQUE INDEX "ContentVersion_itemId_textHash_normalizerVersion_scope_key" ON "ContentVersion"("itemId", "textHash", "normalizerVersion", "scope");
