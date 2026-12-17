import Link from "next/link";
import type { ReactNode } from "react";
import Pill, { type PillTone } from "@/components/Pill";
import { durasi, tanggalJam } from "@/components/format";
import { kodeKeTeks, namaTujuan, type Kasus } from "@/components/kasus";

// Kartu status di halaman resi warga: papan WargaResi, WargaResiPerbaikan, dan WargaResiVariasi.
// Keadaan dibedakan dari tahap dan deadline.status; deadline.label ditampilkan apa adanya.

const LANGKAH = ["Diajukan", "Pemeriksaan", "Diteruskan", "Hasil terkonfirmasi"];
const POSISI: Record<string, number> = { DIAJUKAN: 0, PEMERIKSAAN: 1, PERLU_PERBAIKAN: 1, DITERUSKAN: 2, HASIL_TERKONFIRMASI: 3 };

// Kasus ditutup: penunjuk berhenti di langkah terakhir sebelum penutupan
function posisi(k: Kasus) {
  if (k.stage !== "DITUTUP_BERALASAN") return POSISI[k.stage] ?? 0;
  return POSISI[k.events.findLast((e) => e.stage !== "DITUTUP_BERALASAN")?.stage ?? "DIAJUKAN"] ?? 0;
}
const alasanTerakhir = (k: Kasus, stage: string) => k.events.findLast((e) => e.stage === stage)?.reasonCode ?? "";

const kecil = { margin: "12px 0 0", fontSize: 14, color: "#6B7280" } as const;
const JAM_KANTOR = <p style={kecil}>Waktu dihitung hanya pada jam kantor Senin–Jumat (sekarang 07.00–15.00 WIB); hari libur dan cuti bersama tidak dihitung.</p>;
const nilai = { marginTop: 2, fontWeight: 600, color: "#142B49", fontSize: 18 } as const;

function Dua({ kiri, kanan }: { kiri: [string, string]; kanan: [string, string] }) {
  return (
    <div style={{ marginTop: 26, display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", border: "1px solid #E5F1F8", borderRadius: 12 }}>
      <div style={{ padding: "16px 20px", borderRight: "1px solid #E5F1F8" }}><div style={{ fontSize: 14, color: "#6B7280" }}>{kiri[0]}</div><div style={nilai}>{kiri[1]}</div></div>
      <div style={{ padding: "16px 20px" }}><div style={{ fontSize: 14, color: "#6B7280" }}>{kanan[0]}</div><div style={nilai}>{kanan[1]}</div></div>
    </div>
  );
}
function Satu({ label, isi }: { label: string; isi: string }) {
  return <div style={{ marginTop: 26, border: "1px solid #E5F1F8", borderRadius: 12, padding: "16px 20px" }}><div style={{ fontSize: 14, color: "#6B7280" }}>{label}</div><div style={nilai}>{isi}</div></div>;
}

type Isi = { lencana: [PillTone, string]; judul: string; teks: string; rincian: ReactNode };

function isi(k: Kasus, pendamping: boolean, petugas: boolean): Isi {
  const d = k.deadline;
  const target = <p style={kecil}>Target waktu: {d.label}.</p>;
  switch (k.stage) {
    case "PERLU_PERBAIKAN":
      // Papan PendampingResi: teks lain dan tanpa kotak alasan
      if (pendamping) return {
        lencana: ["peringatan", "Perlu perbaikan"], judul: "Petugas meminta perbaikan berkas.",
        teks: "Pemilik kasus atau Anda dapat mengirim perbaikan. Target waktu baru mulai berjalan setelah petugas mencatat berkas lengkap.",
        rincian: target,
      };
      return {
        lencana: ["peringatan", "Perlu perbaikan"], judul: "Petugas meminta Anda memperbaiki berkas.",
        teks: "Kirim perbaikan di bawah. Target waktu baru mulai berjalan setelah petugas mencatat berkas Anda lengkap.",
        rincian: <>
          <div style={{ marginTop: 26, background: "rgba(245,158,11,.15)", border: "1px solid #F59E0B", borderRadius: 12, padding: "14px 18px", fontSize: 15, color: "#142B49" }}><b>Alasan dari petugas:</b> {kodeKeTeks(alasanTerakhir(k, k.stage)).toLowerCase()}.</div>
          {target}
        </>,
      };
    case "DITERUSKAN": {
      const tujuan = namaTujuan(k.events.findLast((e) => e.stage === "DITERUSKAN" && e.destinationCode)?.destinationCode ?? "");
      return {
        lencana: ["info", "Diteruskan"], judul: `Berkas diteruskan ke ${tujuan}.`,
        teks: "Dinas Sosial sudah meneruskan berkas beserta bukti penyerahan. Hasil tampil di sini setelah instansi mengonfirmasinya.",
        rincian: <><Satu label="Tujuan" isi={tujuan} />{target}</>,
      };
    }
    case "HASIL_TERKONFIRMASI":
      // Hasil aktif hanya bila outcome AKTIF (bukti hasil petugas mengonfirmasi aktif)
      return k.outcome === "AKTIF"
        ? { lencana: ["sukses", "Hasil terkonfirmasi"], judul: pendamping ? "Kepesertaan pemohon sudah aktif." : "Kepesertaan Anda sudah aktif.", teks: "Instansi mengonfirmasi hasilnya lewat bukti yang dicatat petugas. Hanya hasil yang berstatus aktif yang ditampilkan seperti ini.", rincian: target }
        : { lencana: ["sukses", "Hasil terkonfirmasi"], judul: "Hasil sudah dikonfirmasi.", teks: "Instansi mengonfirmasi hasilnya lewat bukti yang dicatat petugas.", rincian: target };
    case "DITUTUP_BERALASAN":
      return {
        lencana: ["aksen", "Ditutup beralasan"], judul: "Permohonan ditutup secara administratif.",
        teks: `Alasan penutupan tersimpan di riwayat. Ini bukan penolakan atas hak ${pendamping ? "pemohon" : "Anda"}; lihat Panduan atau datang ke loket untuk langkah berikutnya.`,
        rincian: <><Satu label="Alasan penutupan" isi={kodeKeTeks(alasanTerakhir(k, k.stage))} />{target}{!petugas && <Link href="/panduan" style={{ display: "inline-block", marginTop: 10, fontWeight: 600 }}>Buka Panduan</Link>}</>,
      };
    case "PEMERIKSAAN":
      if (d.status === "lewat") return {
        lencana: ["galat", "Lewat target"], judul: "Target waktu terlewati.",
        teks: pendamping
          ? "Berkas masih diperiksa. Keterlambatan sudah tercatat dan petugas diberi tahu. Pemohon tidak perlu mengulang pengajuan."
          : "Berkas Anda masih diperiksa. Keterlambatan sudah tercatat dan petugas diberi tahu. Anda tidak perlu mengulang pengajuan.",
        rincian: <><Dua kiri={["Target seharusnya selesai", tanggalJam(d.dueAt!)]} kanan={["Terlambat", durasi(d.overdueMinutes ?? 0)]} />{JAM_KANTOR}</>,
      };
      if (d.status === "dijeda") {
        const jeda = d.pauses?.findLast((p) => !p.resumedAt);
        return {
          lencana: ["peringatan", "Dijeda"], judul: "Penghitungan waktu sedang dijeda.",
          teks: "Petugas menghentikan sementara penghitungan target waktu. Waktu yang berhenti tidak dihitung sebagai keterlambatan.",
          rincian: jeda ? <Dua kiri={["Dijeda sejak", tanggalJam(jeda.pausedAt)]} kanan={["Alasan", kodeKeTeks(jeda.reason)]} /> : target,
        };
      }
      if (d.status === "menunggu_konfirmasi") return {
        lencana: ["info", "Menunggu konfirmasi petugas"], judul: pendamping ? "Perbaikan sudah diterima." : "Perbaikan Anda sudah diterima.",
        teks: "Petugas belum mencatat berkas lengkap, jadi target waktu belum berjalan. Status berubah setelah petugas mengonfirmasi.",
        rincian: target,
      };
      return {
        lencana: ["info", "Sedang diperiksa"], judul: pendamping ? "Berkas sedang diperiksa petugas Dinsos." : "Berkas Anda sedang diperiksa petugas Dinsos.",
        teks: `${pendamping ? "Pemohon" : "Anda"} tidak perlu datang lagi kecuali petugas meminta perbaikan. Status di halaman ini akan berubah.`,
        rincian: d.status === "berjalan"
          ? <><Dua kiri={[`Target selesai tahap ini · ${d.label}`, tanggalJam(d.dueAt!)]} kanan={["Sisa waktu kerja", durasi(d.remainingMinutes ?? 0)]} />{JAM_KANTOR}</>
          : target,
      };
    default: // DIAJUKAN: tidak ada di papan; teks dirangkai dari kalimat papan WargaBaru
      return {
        lencana: ["netral", "Diajukan"], judul: pendamping ? "Permohonan sudah diterima di aplikasi." : "Permohonan Anda sudah diterima di aplikasi.",
        teks: "Petugas belum mulai memeriksa berkas. Diterima di Runutera belum berarti diterima instansi.",
        rincian: target,
      };
  }
}

// pendamping: keadaan Perlu perbaikan mengikuti papan PendampingResi; keadaan lain sama dengan warga, tetapi tidak menyapa pemilik dengan "Anda"
// petugas (papan PetugasKasus): hanya penunjuk langkah dan rincian tenggat; lencana tahap ada di kepala halaman
export default function KartuStatus({ kasus, pendamping = false, petugas = false }: { kasus: Kasus; pendamping?: boolean; petugas?: boolean }) {
  const { lencana, judul, teks, rincian } = isi(kasus, pendamping, petugas);
  const pos = posisi(kasus);
  return (
    <section className="card" style={{ padding: 32 }}>
      {!petugas && <>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}><Pill tone={lencana[0]}>{lencana[1]}</Pill><span style={{ fontSize: 14, color: "#6B7280" }}>Tahap {pos + 1} dari 4</span></div>
        <h2 style={{ margin: "16px 0 0", fontWeight: 600, fontSize: 32, lineHeight: 1.15, letterSpacing: "-.01em", color: "#142B49", textWrap: "balance" }}>{judul}</h2>
        <p style={{ margin: "12px 0 0", maxWidth: "38em" }}>{teks}</p>
      </>}
      <ol style={{ listStyle: "none", margin: petugas ? 0 : "26px 0 0", padding: 0, display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 12, fontSize: 14 }}>
        {LANGKAH.map((l, i) => (
          <li key={l} aria-current={i === pos ? "step" : undefined}>
            <div style={{ height: 6, borderRadius: 3, background: i < pos ? "#142B49" : i === pos ? "#397DB8" : "#E5F1F8" }}></div>
            <div style={{ marginTop: 8, fontWeight: i < pos ? 600 : i === pos ? 700 : 400, color: i <= pos ? "#142B49" : "#6B7280" }}>{l}</div>
          </li>
        ))}
      </ol>
      {rincian}
    </section>
  );
}
