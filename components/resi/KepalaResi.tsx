import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { GET as bacaKasus } from "@/app/api/cases/[receipt]/route";
import { GET as daftarKasus } from "@/app/api/cases/route";
import SalinResi from "@/components/SalinResi";
import { bacaApi } from "@/components/api";
import { tanggalJam } from "@/components/format";
import { namaLayanan, type Kasus } from "@/components/kasus";

// Bagian bersama halaman resi warga, pendamping, dan petugas (papan WargaResi, PendampingResi, PetugasKasus)

// GET /api/cases/{receipt}; resi tidak ada atau tanpa hak = 404 = halaman akses ditolak
// layanan: false untuk petugas, yang tidak punya daftar kasus (GET /api/cases = 403)
export async function bacaResi(resi: string, layanan = true) {
  const { status, data: kasus } = await bacaApi<Kasus, { receipt: string }>(bacaKasus, `/api/cases/${resi}`, { receipt: resi });
  if (status === 404) redirect("/akses-ditolak?kode=404");
  if (status !== 200) throw new Error(`GET /api/cases/{receipt}: ${status}`);
  if (!layanan) return { kasus, layanan: undefined };
  // Rincian kasus tidak memuat kode layanan; daftar kasus (milik warga atau dampingan pendamping) memuatnya
  const { data: daftar } = await bacaApi<{ receipt: string; serviceCode: string }[]>(daftarKasus, "/api/cases");
  return { kasus, layanan: daftar.find((k) => k.receipt === kasus.receipt)?.serviceCode };
}

const salin = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>
);

// Tautan kembali, nomor resi, layanan dan waktu pengajuan, tombol salin (petugas: kanan = lencana tahap dan tenggat)
export function KepalaResi({ kasus, layanan, kembali, kanan }: { kasus: Kasus; layanan?: string; kembali: { href: string; label: string }; kanan?: ReactNode }) {
  return (
    <>
      <Link href={kembali.href} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 15, textDecoration: "none", fontWeight: 500 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>{kembali.label}</Link>
      <div style={{ marginTop: 18, display: "flex", flexWrap: "wrap", gap: "16px 32px", alignItems: "flex-end", justifyContent: "space-between" }}>
        <div style={{ minWidth: 0 }}><h1 className="mono" style={{ margin: 0, fontWeight: 700, fontSize: 36, lineHeight: 1.15, letterSpacing: ".02em", color: "#142B49" }}>{kasus.receipt}</h1>
          <p style={{ margin: "8px 0 0", color: "#6B7280", fontSize: 15 }}>{layanan && `${namaLayanan(layanan)} · `}diajukan {tanggalJam(kasus.createdAt)}</p></div>
        {kanan ?? <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}><SalinResi resi={kasus.receipt} ikon={salin} /></div>}</div>
    </>
  );
}

// Dua kolom halaman resi: isi utama dan panel samping
export function TataResi({ utama, samping }: { utama: ReactNode; samping: ReactNode }) {
  return (
    <div style={{ marginTop: 28, display: "grid", gridTemplateColumns: "minmax(0,1.7fr) minmax(300px,1fr)", gap: 28, alignItems: "start" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>{utama}</div>
      <aside style={{ display: "flex", flexDirection: "column", gap: 24 }}>{samping}</aside></div>
  );
}

// Satu baris di daftar berkas panel samping; "Buka" hanya bila backend mengizinkan (canOpen)
export function BarisBerkas({ id, nama, keterangan, bisaBuka }: { id: string; nama: string; keterangan: string; bisaBuka: boolean }) {
  return (
    <li style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", padding: "10px 0", borderTop: "1px solid #E5F1F8" }}><div style={{ minWidth: 0 }}><div style={{ fontWeight: 600, color: "#142B49", wordBreak: "break-all" }}>{nama}</div><div style={{ fontSize: 14, color: "#6B7280" }}>{keterangan}</div></div>
      {bisaBuka && <a href={`/api/files/${id}`} style={{ fontWeight: 600, fontSize: 14 }}>Buka</a>}</li>
  );
}
