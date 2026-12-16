// Hitungan tenggat dalam jam kantor WIB: Senin-Jumat, kecuali libur nasional dan cuti bersama. Jam buka dan tutup dari versi kalender.
// Fungsi murni (waktu dalam milidetik epoch). Rata-rata layanan di dasbor TIDAK memakai ini (jam kalender).
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WIB = 7 * HOUR; // WIB tanpa musim panas
const MAX_DAYS = 1000;

// holidays: "YYYY-MM-DD"; openMinute/closeMinute: menit sejak 00.00 WIB
export type Calendar = { holidays: Set<string>; years: Set<number>; openMinute: number; closeMinute: number };
export type Pause = { from: number; to: number | null }; // to null = masih dijeda
export class MissingCalendarYear extends Error {}

// Jendela kerja berurutan mulai hari `from`, dikurangi jeda yang sudah selesai
function* windows(from: number, cal: Calendar, pauses: { from: number; to: number }[]): Generator<[number, number]> {
  const first = Math.floor((from + WIB) / DAY);
  for (let day = first; day < first + MAX_DAYS; day++) {
    const date = new Date(day * DAY); // tengah malam UTC yang mewakili tanggal WIB
    if (!cal.years.has(date.getUTCFullYear())) throw new MissingCalendarYear(String(date.getUTCFullYear()));
    const dow = date.getUTCDay();
    if (dow === 0 || dow === 6 || cal.holidays.has(date.toISOString().slice(0, 10))) continue;
    let segs: [number, number][] = [[day * DAY - WIB + cal.openMinute * MIN, day * DAY - WIB + cal.closeMinute * MIN]];
    for (const p of pauses)
      segs = segs.flatMap(([a, b]): [number, number][] =>
        p.to <= a || p.from >= b ? [[a, b]] : ([[a, Math.min(b, p.from)], [Math.max(a, p.to), b]] as [number, number][]).filter(([x, y]) => y > x));
    yield* segs;
  }
  throw new Error(`Rentang tenggat lebih dari ${MAX_DAYS} hari`);
}

export function addBusinessMinutes(start: number, minutes: number, cal: Calendar, pauses: { from: number; to: number }[] = []): number {
  let left = minutes * MIN;
  for (const [a0, b] of windows(start, cal, pauses)) {
    const a = Math.max(a0, start);
    if (b <= a) continue;
    if (b - a >= left) return a + left;
    left -= b - a;
  }
  throw new Error("tidak terjangkau");
}

export function businessMs(from: number, to: number, cal: Calendar, pauses: { from: number; to: number }[] = []): number {
  let total = 0;
  if (to <= from) return 0;
  for (const [a, b] of windows(from, cal, pauses)) {
    if (a >= to) break;
    total += Math.max(0, Math.min(b, to) - Math.max(a, from));
  }
  return total;
}

export type DeadlineState = {
  status: "berjalan" | "lewat" | "dijeda" | "menunggu_informasi";
  dueAt: Date | null;
  overdueMinutes: number;
  remainingMinutes: number | null;
};

export function deadlineState(start: number, minutes: number, cal: Calendar, pauses: Pause[], now: number): DeadlineState {
  try {
    const closed = pauses.filter((p): p is { from: number; to: number } => p.to !== null);
    const open = pauses.find((p) => p.to === null);
    const due = addBusinessMinutes(start, minutes, cal, closed);
    if (open && due > open.from) {
      const used = businessMs(start, open.from, cal, closed);
      return { status: "dijeda", dueAt: null, overdueMinutes: 0, remainingMinutes: Math.ceil((minutes * MIN - used) / MIN) };
    }
    const end = open ? Math.min(now, open.from) : now;
    if (end > due) {
      // lewat tenggat = melewati waktu jatuh tempo; lamanya menit jam kantor yang sudah penuh (minimal 1)
      const late = Math.max(1, Math.floor(businessMs(due, end, cal, closed) / MIN));
      return { status: "lewat", dueAt: new Date(due), overdueMinutes: late, remainingMinutes: null };
    }
    return { status: "berjalan", dueAt: new Date(due), overdueMinutes: 0, remainingMinutes: Math.ceil(businessMs(now, due, cal, closed) / MIN) };
  } catch (e) {
    if (e instanceof MissingCalendarYear) return { status: "menunggu_informasi", dueAt: null, overdueMinutes: 0, remainingMinutes: null };
    throw e;
  }
}
