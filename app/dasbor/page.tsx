import Footer from "@/components/Footer";
import { HeaderSesi } from "@/components/Header";
import { simNow } from "@/lib/clock";
import { prisma } from "@/lib/prisma";
import Dasbor from "./Dasbor";

// GET /api/sim-clock wajib masuk, padahal dasbor publik: jam simulasi dibaca langsung di server
const monthOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit" }).format(d); // "2026-12"
const shift = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

// Membaca sesi atau parameter URL saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Dasbor publik" };

export default async function DasborPublik() {
  const current = monthOf(await simNow(prisma));
  const months = Array.from({ length: 12 }, (_, i) => shift(current, -i)); // bulan berjalan ikut, agar 422 tetap terlihat seperti papan
  return (
    <>
      <HeaderSesi active="/dasbor" />
      <main>
        <section>
          <div style={{ maxWidth: 1280, margin: "0 auto", padding: "56px 40px", boxSizing: "border-box" }}>
            <h1 style={{ margin: 0, fontWeight: 600, fontSize: 40, color: "#142B49" }}>Dasbor publik</h1>
            <p style={{ margin: "12px 0 0", fontSize: 17, color: "#6B7280", maxWidth: "44em" }}>Angka agregat layanan per bulan. Tanpa nama, NIK, atau nomor resi.</p>
            <Dasbor months={months} initial={shift(current, -1)} />
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
