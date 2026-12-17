// Format tampilan WIB seperti papan desain ("2 Nov 2026", "Senin, 2 Nov 2026, 07.12 WIB", "2 jam 41 menit", "1,4 MB")
const parts = (d: Date | string, o: Intl.DateTimeFormatOptions) =>
  Object.fromEntries(new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hourCycle: "h23", ...o })
    .formatToParts(new Date(d)).map((x) => [x.type, x.value]));

export function tanggal(d: Date | string) {
  const p = parts(d, { day: "numeric", month: "short", year: "numeric" });
  return `${p.day} ${p.month} ${p.year}`;
}

// "3 Nov 2026, 10.00": chip jam simulasi, kolom Diajukan di antrean petugas
export function jamSingkat(d: Date | string) {
  const p = parts(d, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${p.day} ${p.month} ${p.year}, ${p.hour}.${p.minute}`;
}

export function tanggalJam(d: Date | string) {
  const p = parts(d, { weekday: "long", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${p.weekday}, ${p.day} ${p.month} ${p.year}, ${p.hour}.${p.minute} WIB`;
}

// Kolom waktu riwayat: ["2 Nov", "07.12"]
export function waktuRiwayat(d: Date | string) {
  const p = parts(d, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return [`${p.day} ${p.month}`, `${p.hour}.${p.minute}`];
}

export function durasi(menit: number) {
  const j = Math.floor(menit / 60), m = menit % 60;
  return [j ? `${j} jam` : "", m || !j ? `${m} menit` : ""].filter(Boolean).join(" ");
}

// Antrean petugas: "6 j 12 mnt", "1 j 05 mnt"
export const jamMenit = (menit: number) => `${Math.floor(menit / 60)} j ${String(menit % 60).padStart(2, "0")} mnt`;

export function ukuran(byte: number) {
  return byte < 1024 * 1024
    ? `${Math.max(1, Math.round(byte / 1024))} KB`
    : `${(byte / 1024 / 1024).toLocaleString("id-ID", { maximumFractionDigits: 1 })} MB`;
}

export const jenisBerkas = (mime: string) => ({ "application/pdf": "PDF", "image/jpeg": "JPG", "image/png": "PNG" })[mime] ?? mime;
