import Link from "next/link";
import { bacaDaftarKasus, JudulHalaman, KartuKosong, KotakInfo, TabelKasus } from "@/components/DaftarKasus";
import { HeaderSesi } from "@/components/Header";
import { PIL } from "@/components/kasus";
import { requirePage } from "@/components/sesi";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Permohonan saya" };

const plus = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
);
const judul = <JudulHalaman judul="Halaman saya" keterangan="Permohonan yang Anda ajukan. Hanya Anda yang dapat melihat daftar ini." />;

// Papan Warga dan WargaKosong
export default async function HalamanSaya() {
  await requirePage("/saya", ["warga"]);
  const kasus = await bacaDaftarKasus();

  return (
    <>
      <HeaderSesi active="/saya" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        {kasus.length === 0 ? (
          <>
            {judul}
            <KartuKosong judul="Anda belum mengajukan permohonan." teks="Setelah Anda mengajukan, nomor resi dan statusnya muncul di sini." maxWidth="34em">
              <div style={{ marginTop: 24, display: "flex", justifyContent: "center" }}><Link href="/ajukan" style={PIL}>{plus}Ajukan permohonan baru</Link></div>
            </KartuKosong>
          </>
        ) : (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "16px 32px", alignItems: "flex-end", justifyContent: "space-between" }}>
              {judul}
              <Link href="/ajukan" style={PIL}>{plus}Ajukan permohonan baru</Link>
            </div>
            <TabelKasus kasus={kasus} basis="/saya" />
            <p style={{ margin: "14px 0 0", fontSize: 14, color: "#6B7280" }}>Menampilkan paling banyak 50 permohonan terbaru. Sisa waktu lengkap ada di halaman tiap resi.</p>
            <KotakInfo style={{ marginTop: 24 }}>Ingin dibantu keluarga atau relawan? Buka salah satu resi, lalu beri izin sementara lewat bagian Pendamping. Izin bisa dicabut kapan saja.</KotakInfo>
          </>
        )}
      </main>
    </>
  );
}
