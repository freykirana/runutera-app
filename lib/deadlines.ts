// Tenggat per instans tahap: dihitung saat dibaca (tanpa cron), memakai versi aturan dan kalender saat tahap dimulai.
import { deadlineState, type Calendar } from "./business-time";
import { awaitingComplete } from "./events";
import { prisma } from "./prisma";

export const NO_DEADLINE_LABEL = "Menunggu informasi tenggat instansi";

export async function loadCalendar(version: number): Promise<Calendar> {
  const c = await prisma.holidayCalendar.findUnique({ where: { version }, include: { holidays: { select: { date: true } } } });
  const days = (c?.holidays ?? []).map((h) => h.date.toISOString().slice(0, 10));
  return { holidays: new Set(days), years: new Set(days.map((d) => Number(d.slice(0, 4)))),
    openMinute: c?.openMinute ?? 0, closeMinute: c?.closeMinute ?? 0 }; // versi tidak ada = years kosong = menunggu informasi
}

export function openDeadline(caseId: string) {
  return prisma.stageDeadline.findFirst({
    where: { caseId, endedAt: null },
    include: { rule: true, pauses: { orderBy: { pausedAt: "asc" } }, overdue: true },
  });
}
export type OpenDeadline = NonNullable<Awaited<ReturnType<typeof openDeadline>>>;

export async function stateOf(d: OpenDeadline, now: Date) {
  return deadlineState(d.startedAt.getTime(), d.rule.minutes, await loadCalendar(d.calendarVersion),
    d.pauses.map((p) => ({ from: p.pausedAt.getTime(), to: p.resumedAt?.getTime() ?? null })), now.getTime());
}

// Tahap akhir: kasus selesai, tenggat tidak dihitung lagi (hanya tampilan saat dibaca; data tenggat tidak diubah)
const FINAL_LABEL: Partial<Record<string, string>> = { HASIL_TERKONFIRMASI: "Selesai", DITUTUP_BERALASAN: "Ditutup" };

export async function deadlineView(caseId: string, now: Date) {
  const { stage } = await prisma.case.findUniqueOrThrow({ where: { id: caseId }, select: { stage: true } });
  const final = FINAL_LABEL[stage];
  if (final) return { label: final, status: "selesai" as const };
  const d = await openDeadline(caseId);
  if (!d && await awaitingComplete(prisma, caseId)) return { label: "Menunggu petugas menyatakan berkas lengkap", status: "menunggu_konfirmasi" as const };
  if (!d) {
    return { label: stage === "PERLU_PERBAIKAN" ? "Menunggu perbaikan dari pemohon" : NO_DEADLINE_LABEL, status: "menunggu_informasi" as const };
  }
  const s = await stateOf(d, now);
  return {
    label: s.status === "menunggu_informasi" ? NO_DEADLINE_LABEL : d.rule.label,
    ruleVersion: d.rule.version, minutes: d.rule.minutes, startedAt: d.startedAt,
    timezone: d.timezone, calendarVersion: d.calendarVersion, ...s,
    pauses: d.pauses.map((p) => ({ reason: p.reason, pausedAt: p.pausedAt, resumedAt: p.resumedAt })),
  };
}
