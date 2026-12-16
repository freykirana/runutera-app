-- AlterTable
ALTER TABLE "DeadlineRule" ADD COLUMN     "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Evidence" ADD COLUMN     "confirmsActive" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "StageDeadline_caseId_endedAt_idx" ON "StageDeadline"("caseId", "endedAt");
