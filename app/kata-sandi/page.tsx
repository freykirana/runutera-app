import { JudulHalaman } from "@/components/DaftarKasus";
import { HeaderSesi } from "@/components/Header";
import { requirePage } from "@/components/sesi";
import { auth } from "@/lib/auth";
import FormKataSandi from "./FormKataSandi";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Ubah kata sandi" };

// Papan KataSandi. Kolom "Pesan yang mungkin muncul" di papan adalah contoh keadaan, ditampilkan di formulir saat terjadi.
export default async function KataSandi() {
  await requirePage("/kata-sandi", ["warga", "pendamping", "petugas"]);
  const { minPasswordLength, maxPasswordLength } = (await auth.$context).password.config; // aturan panjang dari Better Auth
  return (
    <>
      <HeaderSesi active="/kata-sandi" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        <JudulHalaman judul="Ubah kata sandi" keterangan="Berlaku untuk semua peran. Kata sandi tidak bisa diatur ulang sendiri, jadi simpan yang baru dengan aman." />
        <div style={{ marginTop: 28, display: "grid", gridTemplateColumns: "minmax(0,1.3fr) minmax(300px,1fr)", gap: 32, alignItems: "start" }}>
          <FormKataSandi min={minPasswordLength} maks={maxPasswordLength} />
        </div>
      </main>
    </>
  );
}
