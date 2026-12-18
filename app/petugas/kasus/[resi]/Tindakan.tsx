"use client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { TUJUAN, type Kasus } from "@/components/kasus";
import { kodeServer, toast } from "@/components/Toast";
import { Galat, kirim, TOMBOL_BLOK, TOMBOL_BLOK2, TOMBOL_KECIL, TOMBOL_KECIL2 } from "@/components/tindakan";

// Kartu "Tindakan" (papan PetugasKasus) dan formulirnya (papan PetugasAksi). Tombol yang tampil mengikuti tahap
// (docs/kontrak-api.md "Perubahan tahap yang diizinkan"); server tetap memeriksa ulang setiap tindakan.
type Jenis = "lengkap" | "teruskan" | "perbaikan" | "tutup" | "jeda" | "hasil" | "draf" | "terkirim" | "koreksi";

const JUDUL: Record<Jenis, string> = {
  lengkap: "Nyatakan berkas lengkap", teruskan: "Teruskan ke instansi", perbaikan: "Minta perbaikan", tutup: "Tutup beralasan",
  jeda: "Jeda tenggat", hasil: "Catat hasil dari instansi", draf: "Draf eskalasi", terkirim: "Tandai eskalasi terkirim", koreksi: "Koreksi",
};

function daftarTindakan(k: Kasus): Jenis[] {
  const d = k.deadline.status;
  const dasar: Jenis[] = k.stage === "DIAJUKAN" ? ["lengkap"]
    : k.stage === "PEMERIKSAAN" ? (d === "menunggu_konfirmasi" ? ["lengkap", "perbaikan", "tutup"] : ["teruskan", "perbaikan", "tutup", "jeda"])
      : k.stage === "PERLU_PERBAIKAN" ? ["tutup", "koreksi"]
        : k.stage === "DITERUSKAN" ? ["hasil", "tutup", "koreksi"] : ["koreksi"];
  const esk = k.escalations ?? [];
  return [...dasar, ...(esk.some((e) => e.status === "draf") ? ["draf" as const] : []), ...(esk.some((e) => e.status === "disetujui") ? ["terkirim" as const] : [])];
}

// Pesan galat: kalimat papan PetugasAksi bila ada
function pesan(kode: string, jenis: Jenis) {
  switch (kode) {
    case "transisi_tidak_sah": return jenis === "lengkap" ? "Hanya bisa sekali per kiriman. Kasus yang sudah ditandai lengkap ditolak (transisi tidak sah)." : "Tindakan ini tidak sah untuk tahap kasus sekarang (transisi tidak sah).";
    case "berkas_belum_lengkap": return "Ditolak selama kasus menunggu konfirmasi berkas lengkap.";
    case "jeda_tidak_diizinkan": case "sudah_dijeda": return "Jeda tidak diizinkan pada tahap ini, atau tenggat sudah dijeda.";
    case "draf_belum_disetujui": return "Draf belum disetujui.";
    case "tidak_sedang_dijeda": return "Tenggat sedang tidak dijeda.";
    case "tidak_ada_tenggat": return "Kasus ini tidak punya tenggat yang berjalan.";
    case "tujuan_wajib": return "Pilih tujuan.";
    case "bukti_wajib": return "Bukti wajib dicatat lebih dulu.";
    case "data_tidak_valid": return "Isian tidak sah. Periksa kode alasan dan referensi bukti.";
    case "riwayat_rusak": return "Riwayat kasus rusak, jadi tindakan ini ditolak.";
    case "tidak_ada_draf": return "Tidak ada draf eskalasi.";
    case "draf_sudah_disetujui": return "Draf sudah disetujui.";
    case "checkpoint_tidak_tersedia": return "Penyimpanan checkpoint sedang tidak tersedia. Coba lagi nanti.";
  }
}

// Toast sukses per tindakan: judul menyebut hasil, baris kedua langkah berikutnya (gaya papan Toast)
const SUKSES: Record<string, [string, string]> = {
  lengkap: ["Berkas dinyatakan lengkap.", "Penghitungan target waktu dimulai."],
  teruskan: ["Kasus diteruskan.", "Catat hasilnya setelah instansi mengonfirmasi."],
  perbaikan: ["Perbaikan diminta.", "Pemohon dapat mengirim perbaikan dari halaman resi."],
  tutup: ["Kasus ditutup.", "Alasan penutupan tampil di riwayat pemohon."],
  jeda: ["Tenggat dijeda.", "Waktu yang berhenti tidak dihitung sebagai keterlambatan."],
  lanjut: ["Tenggat dilanjutkan.", "Penghitungan target waktu berjalan lagi."],
  hasil: ["Hasil dicatat.", "Kasus berpindah ke Hasil terkonfirmasi."],
  draf: ["Draf eskalasi disetujui.", "Unduh PDF-nya, kirim, lalu tandai terkirim."],
  terkirim: ["Eskalasi ditandai terkirim.", "Bukti pengiriman tersimpan di riwayat."],
  koreksi: ["Koreksi dicatat.", "Riwayat lama tetap tersimpan."],
};

const CATATAN_CHECKPOINT: Record<string, string> = {
  gagal: "Perubahan tersimpan, tetapi checkpoint gagal disimpan. Tekan \"Coba simpan checkpoint\" di kartu Integritas riwayat.",
  rusak: "Perubahan tersimpan, tetapi riwayat kasus rusak sehingga checkpoint tidak disimpan.",
};

const petunjuk = { marginTop: 4, fontSize: 13, color: "#6B7280" } as const;
const KODE_SARAN = "Kode saran; backend menerima kode lain berpola huruf besar, angka, dan garis bawah (2–64).";

function Kode({ id, label, kode, catatan = KODE_SARAN }: { id: string; label: string; kode: string[]; catatan?: string }) {
  return <div><label className="lbl" htmlFor={id}>{label}</label><select id={id} name="kode" className="fld mono">{kode.map((k) => <option key={k}>{k}</option>)}</select><div style={petunjuk}>{catatan}</div></div>;
}
function Referensi({ id, label, placeholder }: { id: string; label: string; placeholder: string }) {
  return <div><label className="lbl" htmlFor={id}>{label}</label><textarea id={id} name="referensi" className="fld" rows={2} required maxLength={500} style={{ height: "auto", padding: "12px 14px" }} placeholder={placeholder} /></div>;
}

type Hasil = { kode?: string; checkpoint?: string };
type Aksi = (f: FormData, tombol: string) => Promise<Hasil>;

// templat: teks yang sama dengan PDF bila draf belum diisi A03 (DEFAULT_FOLLOW_UP, dikirim dari halaman server)
export function Formulir({ jenis, kasus, selesai, templat = "" }: { jenis: Jenis; kasus: Kasus; selesai: (checkpoint?: string) => void; templat?: string }) {
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  const r = kasus.receipt;
  const pindah = async (toStage: string, reasonCode: string, lain: object = {}): Promise<Hasil> => {
    const x = await kirim<{ checkpoint: string }>(`/api/cases/${r}/transitions`, { toStage, reasonCode, ...lain });
    return x.data ? { checkpoint: x.data.checkpoint } : { kode: x.kode };
  };
  // Bukti dicatat lebih dulu, lalu dipakai tindakan berikutnya
  const bukti = async (f: FormData, kind: string, lanjut: (evidenceId: string) => Promise<Hasil>, confirmsActive?: boolean): Promise<Hasil> => {
    const b = await kirim<{ id: string }>(`/api/cases/${r}/evidence`, { kind, reference: String(f.get("referensi") ?? ""), ...(confirmsActive ? { confirmsActive } : {}) });
    return b.data ? lanjut(b.data.id) : { kode: b.kode };
  };
  const draf = (kasus.escalations ?? []).findLast((e) => e.status === "draf");
  const disetujui = (kasus.escalations ?? []).findLast((e) => e.status === "disetujui");
  const draftAi = draf && (kasus.aiJobs ?? []).some((j) => j.module === "A03" && j.subjectId === draf.id && j.status === "selesai");

  async function kirimForm(e: React.FormEvent<HTMLFormElement>, aksi: Aksi) {
    e.preventDefault();
    const tombol = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? "";
    setProses(true);
    setGalat("");
    const h: Hasil = await aksi(new FormData(e.currentTarget), tombol).catch(() => ({ kode: "jaringan" }));
    setProses(false);
    if (h.kode) {
      const p = pesan(h.kode, jenis);
      setGalat(p ?? `Tindakan gagal (${h.kode}). Coba lagi.`);
      toast({ jenis: "galat", judul: "Tindakan belum tersimpan.", isi: p ?? `Tindakan gagal (${h.kode}). Coba lagi.`, kode: kodeServer(h.kode, !!p) });
    } else {
      const [judul, isi] = SUKSES[jenis === "jeda" && tombol === "lanjut" ? "lanjut" : jenis];
      toast({ jenis: "sukses", judul, isi });
      selesai(h.checkpoint);
    }
  }

  const kartu = (keterangan: string, isi: ReactNode, aksi: Aksi) => (
    <form className="card" onSubmit={(e) => kirimForm(e, aksi)} style={{ padding: 22, display: "flex", flexDirection: "column", gap: 14 }}>
      <div><div style={{ fontWeight: 600, color: "#142B49", fontSize: 18 }}>{JUDUL[jenis]}</div><p style={{ margin: "4px 0 0", fontSize: 14, color: "#6B7280" }}>{keterangan}</p></div>
      <fieldset disabled={proses} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>{isi}</fieldset>
      {galat && <Galat style={{ marginTop: 12 }}>{galat}</Galat>}
    </form>
  );

  switch (jenis) {
    case "lengkap": return kartu("Dipakai saat kasus baru atau setelah pemohon mengirim perbaikan (kode BERKAS_LENGKAP). Target waktu mulai berjalan dari sini.",
      <div><button type="submit" style={TOMBOL_KECIL}>Nyatakan berkas lengkap</button></div>,
      () => pindah("PEMERIKSAAN", "BERKAS_LENGKAP"));
    case "teruskan": return kartu("Wajib tujuan dan bukti penyerahan. Bukti dicatat lebih dulu, lalu kasus diteruskan.", <>
      <div><label className="lbl" htmlFor="t1">Tujuan</label><select id="t1" name="tujuan" className="fld">{Object.entries(TUJUAN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <Kode id="t2" label="Kode alasan" kode={["DITERUSKAN_INSTANSI", "DITERUSKAN_KE_INSTANSI"]} />
      <Referensi id="r1" label="Referensi bukti penyerahan" placeholder="Tulis nomor atau keterangan bukti" />
      <div><button type="submit" style={TOMBOL_KECIL}>Teruskan</button></div></>,
    (f) => bukti(f, "penyerahan", (evidenceId) => pindah("DITERUSKAN", String(f.get("kode")), { destinationCode: String(f.get("tujuan")), evidenceId })));
    case "perbaikan": return kartu("Kasus pindah ke Perlu perbaikan dan pemohon diminta mengirim ulang.", <>
      <Kode id="a1" label="Kode alasan" kode={["BERKAS_KURANG"]} />
      <div><button type="submit" style={TOMBOL_KECIL}>Minta perbaikan</button></div></>,
    (f) => pindah("PERLU_PERBAIKAN", String(f.get("kode"))));
    case "tutup": return kartu("Penutupan administratif. Alasan wajib dan terlihat oleh pemohon.", <>
      <Kode id="a2" label="Kode alasan penutupan" kode={["DITUTUP_TIDAK_LAYAK", "DITUTUP_ADMINISTRATIF"]} />
      <div><button type="submit" style={TOMBOL_KECIL2}>Tutup kasus</button></div></>,
    (f) => pindah("DITUTUP_BERALASAN", String(f.get("kode"))));
    case "jeda": return kartu("Menghentikan sementara penghitungan target waktu, hanya bila aturan tahap mengizinkan.", <>
      <Kode id="a3" label="Kode alasan jeda" kode={["MENUNGGU_DATA_INSTANSI"]} catatan="Kode bebas (2–58 karakter). Jangan memakai SELESAI: kode itu sama dengan peristiwa lanjutkan." />
      <div style={{ display: "flex", gap: 10 }}><button type="submit" value="jeda" style={TOMBOL_KECIL}>Jeda</button><button type="submit" value="lanjut" style={TOMBOL_KECIL2}>Lanjutkan</button></div></>,
    async (f, tombol) => {
      const x = tombol === "lanjut" ? await kirim(`/api/cases/${r}/resume`) : await kirim(`/api/cases/${r}/pause`, { reasonCode: String(f.get("kode")) });
      return { kode: x.kode };
    });
    case "hasil": return kartu("Untuk kasus Diteruskan. Hasil terkonfirmasi butuh bukti hasil.", <>
      <Kode id="h1" label="Kode alasan" kode={["HASIL_AKTIF", "KEPESERTAAN_AKTIF"]} />
      <Referensi id="r2" label="Referensi bukti hasil" placeholder="Contoh: surat balasan BPJS nomor ..." />
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, color: "#142B49" }}><input type="checkbox" name="aktif" style={{ marginTop: 3, width: 18, height: 18 }} />Bukti ini menyatakan kepesertaan aktif</label>
      <div><button type="submit" style={TOMBOL_KECIL}>Catat hasil</button></div></>,
    (f) => bukti(f, "hasil", (evidenceId) => pindah("HASIL_TERKONFIRMASI", String(f.get("kode")), { evidenceId }), f.get("aktif") === "on"));
    case "draf": return kartu("Dibuat otomatis satu kali per keterlambatan. Setujui teks yang tampil di layar.", <>
      <div><label className="lbl" htmlFor="d1">Permintaan tindak lanjut {draftAi && <span style={{ background: "rgba(107,92,246,.15)", border: "1px solid #6B5CF6", boxSizing: "border-box", color: "#142B49", fontSize: 12, fontWeight: 600, borderRadius: 4, padding: "1px 7px", marginLeft: 6 }}>Saran AI</span>}</label><textarea id="d1" name="isi" className="fld" rows={5} maxLength={2000} defaultValue={draf?.content || templat} style={{ height: "auto", padding: "12px 14px" }} /><div style={petunjuk}>Paling banyak 2.000 karakter.</div></div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}><button type="submit" style={TOMBOL_KECIL}>Setujui draf</button>{draf && <a href={`/api/cases/${r}/pdf?escalationId=${draf.id}`} style={TOMBOL_KECIL2}>Unduh PDF draf</a>}</div></>,
    async (f) => {
      if (!draf) return { kode: "tidak_ada_draf" };
      // Kirim teks yang sedang tampil di layar (kontrak API bagian Eskalasi)
      const x = await kirim<{ checkpoint: string }>(`/api/escalations/${draf.id}/approve`, { content: String(f.get("isi") ?? "") });
      return x.data ? { checkpoint: x.data.checkpoint } : { kode: x.kode };
    });
    case "terkirim": return kartu("Hanya setelah draf disetujui, dengan bukti pengiriman.", <>
      <Referensi id="r3" label="Referensi bukti pengiriman" placeholder="Contoh: email ke Kepala Bidang, 3 Nov 2026" />
      <div><button type="submit" style={TOMBOL_KECIL}>Tandai terkirim</button></div></>,
    (f) => disetujui ? bukti(f, "pengiriman_draf", async (evidenceId) => {
      const x = await kirim<{ checkpoint: string }>(`/api/escalations/${disetujui.id}/sent`, { evidenceId });
      return x.data ? { checkpoint: x.data.checkpoint } : { kode: x.kode };
    }) : Promise.resolve({ kode: "draf_belum_disetujui" }));
    case "koreksi": return kartu("Peristiwa baru dicatat; riwayat lama tidak diubah. Tidak ada kode khusus koreksi.", <>
      <Kode id="k1" label="Kode alasan koreksi" kode={["KOREKSI_PETUGAS"]} catatan="Kode bebas dengan pola yang sama." />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}><button type="submit" value="PEMERIKSAAN" style={TOMBOL_KECIL2}>Kembalikan ke Pemeriksaan</button><button type="submit" value="DITERUSKAN" style={TOMBOL_KECIL2}>Kembalikan hasil ke Diteruskan</button></div>
      <p style={{ margin: 0, fontSize: 13, color: "#6B7280" }}>Ke Pemeriksaan: dari Perlu perbaikan, Diteruskan, atau Ditutup beralasan.</p></>,
    (f, tombol) => pindah(tombol, String(f.get("kode"))));
  }
}

export default function Tindakan({ kasus, templat }: { kasus: Kasus; templat: string }) {
  const router = useRouter();
  const [buka, setBuka] = useState<Jenis | null>(null);
  const [catatan, setCatatan] = useState("");
  const daftar = daftarTindakan(kasus);
  return (
    <>
      <section className="card" style={{ padding: 24 }}><h2 style={{ margin: 0, fontFamily: "'Public Sans',system-ui,sans-serif", fontWeight: 600, fontSize: 20, color: "#142B49" }}>Tindakan</h2>
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          {daftar.map((j, i) => (
            <button key={j} type="button" aria-expanded={buka === j} onClick={() => { setCatatan(""); setBuka(buka === j ? null : j); }} style={i === 0 ? TOMBOL_BLOK : TOMBOL_BLOK2}>{JUDUL[j]}</button>
          ))}</div>
        <p style={{ margin: "12px 0 0", fontSize: 14, color: "#6B7280" }}>Setiap tindakan masuk riwayat dan tidak bisa dihapus.</p>
        {catatan && <div style={{ marginTop: 12 }}><Galat>{catatan}</Galat></div>}
      </section>
      {buka && daftar.includes(buka) && (
        <Formulir key={buka} jenis={buka} kasus={kasus} templat={templat} selesai={(cp) => { setBuka(null); setCatatan(CATATAN_CHECKPOINT[cp ?? ""] ?? ""); router.refresh(); }} />
      )}
    </>
  );
}
