/*
  Warnings:

  - You are about to drop the column `year` on the `HolidayCalendar` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "HolidayCalendar_year_version_key";

-- AlterTable
ALTER TABLE "HolidayCalendar" DROP COLUMN "year";
