// Dasbor publik (F06): hanya agregat. Ambang diterapkan pada kelompok TERKECIL (ukuran, tahap, wilayah, layanan);
// semua total dijumlahkan dari kelompok yang lolos saja. Jadi total dikurangi bagian yang tampil selalu 0,
// dan kelompok kecil terlihat sama dengan kelompok kosong: null.
import { HttpError } from "./access";
import { simNow } from "./clock";
import { prisma } from "./prisma";

const MIN_APPLICANTS = 5;
const round = (x: number) => Math.round(x * 10) / 10;

type Row = { metric: "aktif" | "selesai" | "ditutup" | "tahap"; stage: string | null; n: number; hours: number | null };

export async function dashboard(month: string | null, region: string | null, service: string | null) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month ?? "")) throw new HttpError(400, "data_tidak_valid");
  const [y, m] = month!.split("-").map(Number);
  const start = new Date(`${month}-01T00:00:00+07:00`);
  const end = new Date(`${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-01T00:00:00+07:00`);
  // Bulan berjalan tidak dibuka: membandingkan angka sebelum dan sesudah satu kasus berubah membocorkan kasus itu
  if (end > await simNow(prisma)) throw new HttpError(422, "bulan_belum_berakhir");

  // shortcut: membaca seluruh peristiwa sampai akhir bulan; cukup untuk demo, simpan ringkasan bulanan jika kasus puluhan ribu
  const rows = await prisma.$queryRaw<Row[]>`
    WITH ev AS (
      SELECT "caseId", seq, "occurredAt", stage, lag(stage) OVER (PARTITION BY "caseId" ORDER BY seq) AS before
      FROM "CaseEvent" WHERE "occurredAt" < ${end}
    ), span AS ( -- satu baris per kunjungan tahap; left_at kosong = masih di tahap itu pada akhir bulan
      SELECT "caseId", stage, "occurredAt" AS entered_at, lead("occurredAt") OVER (PARTITION BY "caseId" ORDER BY seq) AS left_at
      FROM ev WHERE before IS DISTINCT FROM stage
    ), fact AS (
      SELECT c."ownerId", c."regionCode", c."serviceCode",
        CASE WHEN s.left_at IS NOT NULL THEN 'tahap' WHEN s.stage = 'HASIL_TERKONFIRMASI' THEN 'selesai'
             WHEN s.stage = 'DITUTUP_BERALASAN' THEN 'ditutup' ELSE 'aktif' END AS metric,
        CASE WHEN s.left_at IS NOT NULL THEN s.stage::text END AS stage,
        CASE WHEN s.left_at IS NOT NULL THEN extract(epoch FROM s.left_at - s.entered_at)
             WHEN s.stage = 'HASIL_TERKONFIRMASI' THEN extract(epoch FROM s.entered_at - c."createdAt") END / 3600 AS hours
      FROM span s JOIN "Case" c ON c.id = s."caseId"
      WHERE CASE WHEN s.stage IN ('HASIL_TERKONFIRMASI', 'DITUTUP_BERALASAN') THEN s.left_at IS NULL AND s.entered_at >= ${start}
                 ELSE s.left_at IS NULL OR s.left_at >= ${start} END
    ), safe AS (
      SELECT metric, stage, count(*) AS n, sum(hours) AS hours FROM fact
      WHERE (${region}::text IS NULL OR "regionCode" = ${region}) AND (${service}::text IS NULL OR "serviceCode" = ${service})
      GROUP BY metric, stage, "regionCode", "serviceCode"
      HAVING count(DISTINCT "ownerId") >= ${MIN_APPLICANTS}
    )
    SELECT metric, stage, sum(n)::int AS n, (sum(hours) / sum(n))::float8 AS hours FROM safe
    GROUP BY metric, stage ORDER BY hours DESC NULLS LAST, stage`;

  const of = (metric: Row["metric"]) => rows.find((r) => r.metric === metric);
  const done = of("selesai");
  const slowest = of("tahap"); // terurut dari yang terlama
  return {
    month, region, service,
    activeCases: of("aktif")?.n ?? null,
    closedAdministratively: of("ditutup")?.n ?? null,
    avgServiceHours: done ? round(done.hours!) : null,
    divisor: done?.n ?? null,
    slowestStage: slowest ? { stage: slowest.stage, avgHours: round(slowest.hours!), observations: slowest.n } : null,
  };
}
