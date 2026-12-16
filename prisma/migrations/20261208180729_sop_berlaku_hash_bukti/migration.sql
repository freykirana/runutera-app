/*
  Warnings:

  - Added the required column `sha256` to the `Evidence` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Evidence" ADD COLUMN     "sha256" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "SopVersion" ADD COLUMN     "effectiveFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "VerificationResult" ADD COLUMN     "reason" TEXT;
