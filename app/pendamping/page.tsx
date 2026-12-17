import { bacaDaftarKasus, JudulHalaman, KartuKosong, KotakInfo, TabelKasus } from "@/components/DaftarKasus";
import { HeaderSesi } from "@/components/Header";
import { requirePage } from "@/components/sesi";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Kasus yang saya dampingi" };

const judul = <JudulHalaman judul="Kasus yang saya dampingi" keterangan="Hanya kasus yang pemiliknya beri izin kepada Anda, dan izinnya masih berlaku." />;

// Papan Pendamping dan PendampingKosong. GET /api/cases untuk pendamping = kasus dengan izin aktif.
export default async function KasusDampingan() {
  await requirePage("/pendamping", ["pendamping"]);
  const kasus = await bacaDaftarKasus();

  return (
    <>
      <HeaderSesi active="/pendamping" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        {judul}
        {kasus.length === 0 ? (
          <KartuKosong judul="Belum ada kasus yang Anda dampingi." maxWidth="36em"
            teks="Minta pemilik kasus memberi izin ke email akun pendamping Anda lewat halaman resi mereka. Kasusnya muncul di sini setelah izin diberikan." />
        ) : (
          <>
            <TabelKasus kasus={kasus} basis="/pendamping" />
            <p style={{ margin: "14px 0 0", fontSize: 14, color: "#6B7280" }}>Menampilkan paling banyak 50 kasus terbaru.</p>
            <div style={{ marginTop: 24, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
              <KotakInfo>Kasus hilang dari daftar ini bila pemiliknya mencabut izin atau izinnya berakhir. Itu normal.</KotakInfo>
              <KotakInfo>Anda tidak dapat mengajukan permohonan baru. Pengajuan dilakukan oleh pemilik kasus.</KotakInfo>
            </div>
          </>
        )}
      </main>
    </>
  );
}
