import Link from "next/link";
import MasukIlustrasi from "@/components/ilustrasi/MasukIlustrasi";
import FormMasuk from "./FormMasuk";

// Membaca parameter URL (ke, alasan) saat diminta
export const instant = false;
export const metadata = { title: "Masuk" };

// Dua panel dari docs/desain/Masuk.dc.html (disalin lewat pengubah HTML->JSX); tanpa header dan footer, seperti papan
export default async function Masuk({ searchParams }: PageProps<"/masuk">) {
  const { ke, alasan } = await searchParams;
  const next = typeof ke === "string" ? ke : undefined;
  const notice = alasan === "sesi" ? "sesi" : next ? "dialihkan" : undefined;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "5fr 7fr", minHeight: "100vh", flex: 1 }}>
      <aside style={{ background: "#142B49", color: "#fff", padding: "48px", boxSizing: "border-box", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: "32px" }}>
        <Link href="/" style={{ display: "flex", alignItems: "center", gap: "12px", color: "#fff", textDecoration: "none", width: "fit-content" }}>
          <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true">
            <path d="M13 8V40" stroke="#fff" strokeWidth="6" />
            <path d="M13 11H27A9 9 0 0 1 27 29H13" stroke="#fff" strokeWidth="6" />
            <path d="M22 29h8l4 4h-8zM29 36h8l4 4h-8z" fill="#8EBCE6" />
          </svg>
          <span style={{ fontFamily: "var(--font-archivo),system-ui,sans-serif", fontWeight: 800, fontSize: "22px", letterSpacing: "-0.02em", color: "#fff" }}>
            Runutera
          </span>
        </Link>
        <div style={{ display: "flex", flexDirection: "column", gap: "24px", justifyContent: "center", flex: "1" }}>
          <div style={{ maxWidth: "28em", display: "flex", flexDirection: "column", gap: "12px" }}>
            <h1 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 700, fontSize: "36px", lineHeight: "44px", letterSpacing: "-0.015em", color: "#fff" }}>
              Satu pintu masuk untuk semua peran.
            </h1>
            <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px", color: "#8EBCE6" }}>
              Sistem mengenali peran akun Anda setelah autentikasi berhasil, lalu membuka portal yang sesuai.
            </p>
          </div>
          <figure style={{ margin: "0", width: "100%", maxWidth: "380px" }}>
            <MasukIlustrasi />
          </figure>
        </div>
        <div style={{ borderTop: "1px solid rgba(57,125,184,.4)", paddingTop: "24px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <p style={{ margin: "0", fontSize: "13px", fontWeight: 500, color: "#8EBCE6" }}>
            Sesi masuk diverifikasi dan dilindungi oleh server autentikasi Runutera.
          </p>
          <Link href="/" style={{ display: "inline-flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", fontWeight: 600, textDecoration: "none" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
            Kembali ke beranda
          </Link>
        </div>
      </aside>
      <main style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "48px", boxSizing: "border-box", background: "#F8FAFC" }}>
        <div style={{ width: "100%", maxWidth: "448px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div>
              <h2 style={{ margin: "0", fontSize: "28px", lineHeight: "36px", fontWeight: 600, letterSpacing: "-0.01em", color: "#142B49" }}>
                Masuk ke Runutera
              </h2>
              <p style={{ margin: "6px 0 0", fontSize: "15px", lineHeight: "24px", color: "#6B7280" }}>
                Akun dibuat oleh tim penyelenggara. Pendaftaran mandiri tidak tersedia.
              </p>
            </div>
            <FormMasuk next={next} notice={notice} />
            <div style={{ background: "#E5F1F8", borderRadius: "12px", padding: "14px 16px", fontSize: "14px", color: "#142B49", display: "flex", flexDirection: "column", gap: "6px" }}>
              <div>
                <strong>
                  Warga
                </strong>
                {" langsung ke Halaman saya."}
              </div>
              <div>
                <strong>
                  Pendamping
                </strong>
                {" ke Kasus yang saya dampingi."}
              </div>
              <div>
                <strong>
                  Petugas
                </strong>
                {" ke Antrean berkas unit."}
              </div>
            </div>
            <p style={{ margin: "0", fontSize: "13px", lineHeight: "18px", fontWeight: 500, textAlign: "center", color: "#6B7280" }}>
              Kata sandi tidak bisa diatur ulang sendiri. Hubungi tim penyelenggara bila lupa.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
