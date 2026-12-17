import Pill from "@/components/Pill";
import { waktuRiwayat } from "@/components/format";
import { kodeKeTeks, namaTujuan, TAHAP, type Kasus, type Peristiwa } from "@/components/kasus";
import PeriksaUlang from "./PeriksaUlang";

// Bagian Riwayat (papan WargaResi; keadaan rusak dan belum diverifikasi dari WargaResiVariasi)
const kalimat = (kode: string) => `${kodeKeTeks(kode)}.`;

// Petugas (papan PetugasKasus): keterangan diawali pelakunya ("Pemohon. Belum berarti diterima instansi.")
const PELAKU: Record<string, string> = { warga: "Pemohon", pendamping: "Pendamping", petugas: "Petugas", sistem: "Sistem" };

function teks(e: Peristiwa, petugas: boolean): [string, string?] {
  if (!petugas) return teksDasar(e, false);
  const [judul, ket] = teksDasar(e, true);
  return [judul, [PELAKU[e.actorRole] ?? e.actorRole, ket?.replace(/\.$/, "")].filter(Boolean).join(". ") + "."];
}

function teksDasar(e: Peristiwa, petugas: boolean): [string, string?] {
  switch (e.reasonCode) {
    case "DITERIMA_APLIKASI": return ["Permohonan diterima di aplikasi", "Belum berarti diterima instansi."];
    case "BERKAS_LENGKAP": return ["Berkas dinyatakan lengkap", petugas ? "Penghitungan target waktu dimulai." : "Penghitungan target waktu dimulai dari sini."];
    case "PERBAIKAN_DIKIRIM": return ["Perbaikan dikirim", e.actorRole === "pendamping" && !petugas ? "Dikirim oleh pendamping." : undefined];
    case "TENGGAT_TERLAMPAUI": return ["Target waktu terlewati"];
    case "JEDA_SELESAI": return ["Penghitungan waktu dilanjutkan"];
    case "ESKALASI_DISETUJUI": return ["Permintaan tindak lanjut disetujui petugas"];
    case "ESKALASI_DIKIRIM": return ["Permintaan tindak lanjut dikirim"];
  }
  if (e.reasonCode.startsWith("JEDA_")) return ["Penghitungan waktu dijeda", kalimat(e.reasonCode.slice(5))];
  switch (e.stage) {
    case "PERLU_PERBAIKAN": return ["Perbaikan diminta petugas", kalimat(e.reasonCode)];
    case "DITERUSKAN": return [`Berkas diteruskan ke ${namaTujuan(e.destinationCode ?? "")}`];
    case "HASIL_TERKONFIRMASI": return ["Hasil terkonfirmasi"]; // tanpa kode alasan: hasil aktif hanya dari outcome
    case "DITUTUP_BERALASAN": return ["Permohonan ditutup", kalimat(e.reasonCode)];
  }
  return [TAHAP[e.stage] ?? e.stage, kalimat(e.reasonCode)];
}

const LANJUT = "Catatan berikutnya muncul saat ada perubahan status.";
const SEKARANG: Record<string, [string, string]> = {
  DIAJUKAN: ["Menunggu pemeriksaan petugas", LANJUT],
  PEMERIKSAAN: ["Menunggu keputusan pemeriksaan", LANJUT],
  PERLU_PERBAIKAN: ["Menunggu perbaikan dari Anda", "Setelah Anda mengirim, kasus kembali ke Pemeriksaan."],
  DITERUSKAN: ["Menunggu konfirmasi instansi", LANJUT],
};

const kolom = { display: "grid", gridTemplateColumns: "96px 20px minmax(0,1fr)", gap: "0 16px" } as const;
const waktu = { fontSize: 13, color: "#6B7280", paddingTop: 2 } as const;
const garis = <span style={{ flex: 1, width: 2, background: "#8EBCE6" }}></span>;

export default function Riwayat({ kasus, pendamping = false, petugas = false }: { kasus: Kasus; pendamping?: boolean; petugas?: boolean }) {
  const v = kasus.verification;
  // Papan PendampingResi; petugas: kalimat "Sekarang" dari papan PetugasKasus, Perlu perbaikan memakai label tenggat backend
  const sekarang = petugas && SEKARANG[kasus.stage]
    ? kasus.stage === "PERLU_PERBAIKAN" ? ["Menunggu perbaikan dari pemohon", "Setelah perbaikan dikirim, kasus kembali ke Pemeriksaan."] : [SEKARANG[kasus.stage][0], "Catatan berikutnya muncul saat ada perubahan."]
    : pendamping && kasus.stage === "PERLU_PERBAIKAN"
      ? ["Menunggu perbaikan dari pemilik kasus", "Setelah perbaikan dikirim, kasus kembali ke Pemeriksaan."]
      : SEKARANG[kasus.stage];
  const adaBelum = kasus.events.some((e) => !e.verified);
  return (
    <section className="card" style={{ padding: 32 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontWeight: 600, fontSize: 26, color: "#142B49" }}>Riwayat</h2>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          {v.status === "utuh"
            ? <span style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "rgba(23,132,63,.15)", border: "1px solid #17843F", boxSizing: "border-box", color: "#142B49", fontWeight: 600, fontSize: 14, borderRadius: 999, padding: "4px 12px" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#17843F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3zM8.5 12l2.5 2.5 4.5-5" /></svg>Riwayat utuh</span>
            : v.status === "rusak" ? <Pill tone="galat">Riwayat rusak</Pill> : <Pill tone="netral">Belum diverifikasi</Pill>}
          <PeriksaUlang resi={kasus.receipt} />
        </div>
      </div>
      {v.status === "rusak"
        ? <p style={{ margin: "8px 0 0", fontSize: 15, color: "#6B7280" }}>{petugas
          ? `Pemeriksaan menemukan catatan yang tidak cocok${v.reason ? ` (${v.reason})` : ""}. Halaman ini tidak menyembunyikan temuan itu.`
          : <>Pemeriksaan menemukan catatan yang tidak cocok. Hubungi loket dan bawa nomor resi {pendamping ? "ini" : "Anda"}. Halaman ini tidak menyembunyikan temuan itu.</>}</p>
        : <>
          {v.status === "utuh" && <p style={{ margin: "8px 0 0", fontSize: 15, color: "#6B7280" }}>{v.coveredSeq} catatan saling terhubung dan tanda tangan digitalnya valid. Tidak ada catatan yang diubah setelah dibuat.</p>}
          {adaBelum && <p style={{ margin: "8px 0 0", fontSize: 15, color: "#6B7280" }}>Catatan yang belum diperiksa ditandai &quot;Belum diverifikasi&quot; pada barisnya. Tekan Periksa ulang untuk memeriksanya.</p>}
        </>}
      <ol style={{ listStyle: "none", margin: "22px 0 0", padding: 0 }}>
        {kasus.events.map((e, i) => {
          const [judul, ket] = teks(e, petugas);
          const [hari, jam] = waktuRiwayat(e.occurredAt);
          const akhir = !sekarang && i === kasus.events.length - 1;
          return (
            <li key={e.seq} style={kolom}>
              <div className="mono" style={waktu}>{hari}<br />{jam}</div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}><span style={{ width: 12, height: 12, borderRadius: "50%", background: "#142B49", marginTop: 6 }}></span>{!akhir && garis}</div>
              <div style={{ paddingBottom: akhir ? 0 : 22 }}>
                <div style={{ fontWeight: 600, color: "#142B49" }}>{judul}</div>
                {ket && <div style={{ fontSize: 14, color: "#6B7280" }}>{ket}</div>}
                {!e.verified && <div style={{ marginTop: 4, fontSize: 12, color: "#6B7280" }}>Belum diverifikasi</div>}
              </div>
            </li>
          );
        })}
        {sekarang && (
          <li style={kolom}>
            <div className="mono" style={waktu}>Sekarang</div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}><span style={{ width: 12, height: 12, borderRadius: "50%", background: "#fff", border: "2px solid #397DB8", boxSizing: "border-box", marginTop: 6 }}></span></div>
            <div style={{ paddingBottom: 0 }}><div style={{ fontWeight: 600, color: "#142B49" }}>{sekarang[0]}</div><div style={{ fontSize: 14, color: "#6B7280" }}>{sekarang[1]}</div></div>
          </li>
        )}
      </ol>
    </section>
  );
}
