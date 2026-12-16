// Uji murni hitungan jam kantor (tanpa database)
import { test } from "node:test";
import assert from "node:assert/strict";
import { addBusinessMinutes, deadlineState, type Calendar } from "../lib/business-time";
import { HOLIDAYS } from "../lib/holidays";

const days = Object.entries(HOLIDAYS).flatMap(([y, k]) => [...k.libur, ...k.cuti_bersama].map((md) => `${y}-${md}`));
const cal: Calendar = { holidays: new Set(days), years: new Set([2026, 2027]), openMinute: 420, closeMinute: 900 };
const wib = (s: string) => new Date(`${s}+07:00`).getTime();
const due = (start: string, minutes = 15) => new Date(addBusinessMinutes(wib(start), minutes, cal)).toISOString();
const iso = (s: string) => new Date(`${s}+07:00`).toISOString();

test("contoh demo: mulai 09.00, target 15 menit, pukul 09.16 = lewat 1 menit", () => {
  const s = deadlineState(wib("2027-01-04T09:00"), 15, cal, [], wib("2027-01-04T09:16"));
  assert.equal(s.status, "lewat");
  assert.equal(s.overdueMinutes, 1);
  assert.equal(s.dueAt!.toISOString(), iso("2027-01-04T09:15"));
  assert.equal(deadlineState(wib("2027-01-04T09:00"), 15, cal, [], wib("2027-01-04T09:14")).status, "berjalan");
  // menit yang sudah penuh: 09.16.59 masih "1 menit", 09.17 baru "2 menit"; beberapa detik lewat tetap 1
  const late = (now: string) => deadlineState(wib("2027-01-04T09:00"), 15, cal, [], wib(now)).overdueMinutes;
  assert.deepEqual(["2027-01-04T09:15:05", "2027-01-04T09:16:59", "2027-01-04T09:17:00"].map(late), [1, 1, 2]);
});

test("lewat jam kantor: sisa waktu pindah ke pagi hari kerja berikutnya", () => {
  assert.equal(due("2026-12-09T14:50"), iso("2026-12-10T07:05")); // Rabu sore -> Kamis pagi
  assert.equal(due("2026-12-14T06:00"), iso("2026-12-14T07:15")); // sebelum buka
  assert.equal(due("2026-12-14T16:00"), iso("2026-12-15T07:15")); // setelah tutup
  // terlambat semalam: dihitung jam kantor (5 menit sore + 5 menit pagi)
  const s = deadlineState(wib("2026-12-09T14:40"), 15, cal, [], wib("2026-12-10T07:05"));
  assert.equal(s.overdueMinutes, 10);
});

test("akhir pekan dilewati", () => {
  assert.equal(due("2026-12-11T14:55"), iso("2026-12-14T07:10")); // Jumat -> Senin
  assert.equal(due("2026-12-12T10:00"), iso("2026-12-14T07:15")); // mulai Sabtu
});

test("libur nasional dan cuti bersama dilewati", () => {
  // 24 Des cuti bersama, 25 Des libur, 26-27 akhir pekan
  assert.equal(due("2026-12-23T14:50"), iso("2026-12-28T07:05"));
});

test("pergantian tahun memakai kalender tahun berikutnya", () => {
  // 31 Des Kamis -> 1 Jan libur -> akhir pekan -> Senin 4 Jan; 5 Jan 2027 juga libur
  assert.equal(due("2026-12-31T14:55"), iso("2027-01-04T07:10"));
  assert.equal(due("2027-01-04T14:55"), iso("2027-01-06T07:10"));
});

test("tahun tanpa data kalender: menunggu informasi tenggat", () => {
  assert.equal(deadlineState(wib("2028-01-03T09:00"), 15, cal, [], wib("2028-01-03T09:01")).status, "menunggu_informasi");
  // mulai di 2027 tetapi tenggat jatuh di 2028
  assert.equal(deadlineState(wib("2027-12-31T14:55"), 15, cal, [], wib("2027-12-31T14:56")).status, "menunggu_informasi");
});

test("jeda yang sudah selesai menggeser tenggat; jeda berjalan membekukan", () => {
  const start = wib("2027-01-04T09:00");
  const s = deadlineState(start, 15, cal, [{ from: wib("2027-01-04T09:05"), to: wib("2027-01-04T09:20") }], wib("2027-01-04T09:25"));
  assert.equal(s.status, "berjalan");
  assert.equal(s.dueAt!.toISOString(), iso("2027-01-04T09:30"));
  const p = deadlineState(start, 15, cal, [{ from: wib("2027-01-04T09:05"), to: null }], wib("2027-01-04T11:00"));
  assert.equal(p.status, "dijeda");
  assert.equal(p.remainingMinutes, 10);
});
