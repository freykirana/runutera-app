-- DropForeignKey
ALTER TABLE "FileAttachment" DROP CONSTRAINT "FileAttachment_caseId_fkey";

-- DropForeignKey
ALTER TABLE "FileData" DROP CONSTRAINT "FileData_fileId_fkey";

-- AlterTable
ALTER TABLE "FileAttachment" ADD COLUMN     "replacedAt" TIMESTAMPTZ(3),
ADD COLUMN     "reviewedAt" TIMESTAMPTZ(3),
ADD COLUMN     "reviewedById" TEXT,
ADD COLUMN     "uploadedById" TEXT NOT NULL,
ALTER COLUMN "caseId" DROP NOT NULL;

-- AlterTable
-- Versi yang sudah ada memakai jam yang selama ini berlaku (07.00-15.00); versi baru wajib menyebut jamnya
ALTER TABLE "HolidayCalendar" ADD COLUMN     "openMinute" INTEGER NOT NULL DEFAULT 420,
ADD COLUMN     "closeMinute" INTEGER NOT NULL DEFAULT 900;
ALTER TABLE "HolidayCalendar" ALTER COLUMN "openMinute" DROP DEFAULT, ALTER COLUMN "closeMinute" DROP DEFAULT,
ADD CONSTRAINT "HolidayCalendar_jam_check" CHECK (0 <= "openMinute" AND "openMinute" < "closeMinute" AND "closeMinute" <= 1440);

-- CreateIndex
CREATE INDEX "FileAttachment_caseId_idx" ON "FileAttachment"("caseId");

-- CreateIndex
CREATE INDEX "FileAttachment_uploadedById_caseId_idx" ON "FileAttachment"("uploadedById", "caseId");

-- AddForeignKey
ALTER TABLE "FileAttachment" ADD CONSTRAINT "FileAttachment_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileData" ADD CONSTRAINT "FileData_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "FileAttachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
