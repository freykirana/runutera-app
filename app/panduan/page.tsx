import Link from "next/link";
import Footer from "@/components/Footer";
import { HeaderSesi } from "@/components/Header";
import { getViewer } from "@/components/sesi";
import { findSop } from "@/lib/cases";
import { prisma } from "@/lib/prisma";
import TanyaSop from "./TanyaSop";

// Satu-satunya layanan dan wilayah demo (prisma/seed.ts)
const SERVICE = "REAKTIVASI_PBI_JKN";
const REGION = "3374";

// Membaca sesi dan status modul saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Panduan" };

// Disalin dari docs/desain/PanduanBaru.dc.html lewat pengubah HTML->JSX. Tanya SOP setelah masuk: PanduanSOP.dc.html.
export default async function Panduan() {
  const [viewer, a01] = await Promise.all([getViewer(), prisma.aiModule.findUnique({ where: { module: "A01" } })]);
  const sopOn = a01?.enabled ?? false; // modul mati: Tanya SOP dan kartu ajakannya tidak tampil sama sekali
  const sop = viewer && sopOn ? await findSop(SERVICE, REGION) : null;

  return (
    <>
      <HeaderSesi active="/panduan" />
      <section style={{ background: "#E5F1F8" }}>
        <div style={{ maxWidth: "1248px", margin: "0 auto", padding: "48px 28px", boxSizing: "border-box" }}>
          <div style={{ fontSize: "14px", color: "#6B7280" }}>
            <Link href="/" style={{ textDecoration: "none" }}>
              Beranda
            </Link>
            {" / Panduan"}
          </div>
          <div style={{ marginTop: "12px" }}>
            <h1 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 700, fontSize: "44px", lineHeight: "1.1", letterSpacing: "-0.015em", color: "#142B49", textWrap: "balance" }}>
              Mengurus reaktivasi PBI JKN di Kota Semarang
            </h1>
          </div>
          <p style={{ margin: "14px 0 0", maxWidth: "40em", fontSize: "18px" }}>
            Pilih layanan Anda, lihat apa yang perlu disiapkan, lalu ajukan dan pantau berkas Anda setelah masuk.
          </p>
        </div>
      </section>
      <main style={{ maxWidth: "1248px", margin: "0 auto", padding: "40px 28px 64px", boxSizing: "border-box", display: "grid", gridTemplateColumns: "minmax(0,1.6fr) minmax(300px,1fr)", gap: "32px", alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
          <div className="card" style={{ padding: "28px" }}>
            <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "1.2", letterSpacing: "-0.01em", color: "#142B49" }}>
              Pilih jalur Anda
            </h2>
            <div style={{ marginTop: "18px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
              <div>
                <label className="lbl" htmlFor="wil" style={{ fontWeight: 500 }}>
                  Wilayah
                </label>
                <select id="wil" className="fld">
                  <option>
                    Kota Semarang
                  </option>
                </select>
              </div>
              <div>
                <label className="lbl" htmlFor="keb" style={{ fontWeight: 500 }}>
                  Kebutuhan
                </label>
                <select id="keb" className="fld">
                  <option>
                    Reaktivasi PBI JKN
                  </option>
                </select>
              </div>
            </div>
            <div style={{ marginTop: "16px", fontSize: "14px", color: "#6B7280" }}>
              Layanan lain belum tersedia. Jika jalur Anda belum jelas, tanyakan langsung ke loket Dinas Sosial.
            </div>
          </div>
          <div className="card" style={{ padding: "28px" }}>
            <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "1.2", letterSpacing: "-0.01em", color: "#142B49" }}>
              Yang perlu disiapkan
            </h2>
            <ul style={{ listStyle: "none", margin: "14px 0 0", padding: "0" }}>
              <li style={{ display: "flex", gap: "12px", padding: "14px 0", borderTop: "1px solid #E5F1F8" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#17843F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
                <div>
                  <div style={{ fontWeight: 600, color: "#142B49" }}>
                    Kartu Keluarga (KK)
                  </div>
                  <div style={{ fontSize: "15px", color: "#6B7280" }}>
                    Foto atau pindaian yang terbaca jelas.
                  </div>
                </div>
              </li>
              <li style={{ display: "flex", gap: "12px", padding: "14px 0", borderTop: "1px solid #E5F1F8" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#17843F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
                <div>
                  <div style={{ fontWeight: 600, color: "#142B49" }}>
                    Surat keterangan dari fasilitas kesehatan tingkat pertama
                  </div>
                  <div style={{ fontSize: "15px", color: "#6B7280" }}>
                    Puskesmas atau klinik tempat Anda terdaftar.
                  </div>
                </div>
              </li>
            </ul>
            <div style={{ marginTop: "14px", background: "rgba(160,103,7,.15)", border: "1px solid #A06707", borderRadius: "12px", padding: "12px 16px", fontSize: "14px" }}>
              Daftar ini contoh dari panduan PPID Kota Semarang. Daftar yang berlaku mengikuti SOP Dinas Sosial yang terbaru. Format PDF, JPG, atau PNG, paling besar 4 MB per berkas, paling banyak 5 berkas.
            </div>
          </div>
          <div className="card" style={{ padding: "28px" }}>
            <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "1.2", letterSpacing: "-0.01em", color: "#142B49" }}>
              Alurnya
            </h2>
            <ol style={{ listStyle: "none", margin: "14px 0 0", padding: "0" }}>
              <li style={{ display: "flex", gap: "16px", padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <span style={{ width: "36px", height: "36px", borderRadius: "50%", background: "#142B49", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flex: "none" }}>
                  1
                </span>
                <div>
                  <div style={{ fontWeight: 600, color: "#142B49" }}>
                    Masuk dan ajukan
                  </div>
                  <div style={{ fontSize: "15px", color: "#263445" }}>
                    Isi data dan lampirkan berkas. Nomor resi terbit setelah terkirim.
                  </div>
                </div>
              </li>
              <li style={{ display: "flex", gap: "16px", padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <span style={{ width: "36px", height: "36px", borderRadius: "50%", background: "#142B49", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flex: "none" }}>
                  2
                </span>
                <div>
                  <div style={{ fontWeight: 600, color: "#142B49" }}>
                    Berkas diperiksa
                  </div>
                  <div style={{ fontSize: "15px", color: "#263445" }}>
                    Petugas menyatakan berkas lengkap, lalu target waktu mulai dihitung.
                  </div>
                </div>
              </li>
              <li style={{ display: "flex", gap: "16px", padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <span style={{ width: "36px", height: "36px", borderRadius: "50%", background: "#142B49", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flex: "none" }}>
                  3
                </span>
                <div>
                  <div style={{ fontWeight: 600, color: "#142B49" }}>
                    Diteruskan ke BPJS Kesehatan
                  </div>
                  <div style={{ fontSize: "15px", color: "#263445" }}>
                    Dinas Sosial meneruskan berkas. Resi menampilkan tujuan dan waktunya.
                  </div>
                </div>
              </li>
              <li style={{ display: "flex", gap: "16px", padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <span style={{ width: "36px", height: "36px", borderRadius: "50%", background: "#142B49", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flex: "none" }}>
                  4
                </span>
                <div>
                  <div style={{ fontWeight: 600, color: "#142B49" }}>
                    Hasil dikonfirmasi
                  </div>
                  <div style={{ fontSize: "15px", color: "#263445" }}>
                    Status aktif hanya tampil bila instansi sudah mengonfirmasinya.
                  </div>
                </div>
              </li>
            </ol>
          </div>
          <div className="card" style={{ padding: "28px" }}>
            <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "1.2", letterSpacing: "-0.01em", color: "#142B49" }}>
              Pertanyaan yang sering muncul
            </h2>
            <div style={{ marginTop: "12px" }}>
              <details open style={{ padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <summary style={{ fontWeight: 600, color: "#142B49", display: "flex", justifyContent: "space-between", gap: "12px", cursor: "pointer", listStyle: "none" }}>
                  Apakah saya perlu akun?
                  <svg className="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </summary>
                <p style={{ margin: "8px 0 0", fontSize: "15px", color: "#263445" }}>
                  Ya. Pengajuan dan pemantauan dilakukan setelah masuk. Akun disediakan tim penyelenggara.
                </p>
              </details>
              <details style={{ padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <summary style={{ fontWeight: 600, color: "#142B49", display: "flex", justifyContent: "space-between", gap: "12px", cursor: "pointer", listStyle: "none" }}>
                  Bisakah keluarga membantu?
                  <svg className="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </summary>
                <p style={{ margin: "8px 0 0", fontSize: "15px", color: "#263445" }}>
                  Bisa. Pemilik kasus memberi izin kepada akun pendamping lewat halaman resi, dan izin bisa dicabut kapan saja.
                </p>
              </details>
              <details style={{ padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <summary style={{ fontWeight: 600, color: "#142B49", display: "flex", justifyContent: "space-between", gap: "12px", cursor: "pointer", listStyle: "none" }}>
                  Kenapa target waktunya belum ada?
                  <svg className="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </summary>
                <p style={{ margin: "8px 0 0", fontSize: "15px", color: "#263445" }}>
                  Target dihitung setelah petugas menyatakan berkas lengkap.
                </p>
              </details>
              <details style={{ padding: "16px 0", borderTop: "1px solid #E5F1F8" }}>
                <summary style={{ fontWeight: 600, color: "#142B49", display: "flex", justifyContent: "space-between", gap: "12px", cursor: "pointer", listStyle: "none" }}>
                  Bagaimana jika riwayat ditandai rusak?
                  <svg className="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </summary>
                <p style={{ margin: "8px 0 0", fontSize: "15px", color: "#263445" }}>
                  Hubungi loket dan bawa nomor resi Anda.
                </p>
              </details>
            </div>
          </div>
          {sopOn && (viewer ? <TanyaSop serviceCode={SERVICE} regionCode={REGION} guideUrl={sop?.url ?? null} /> : (
            <section id="tanya" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "1.2", letterSpacing: "-0.01em", color: "#142B49" }}>
                  Tanya SOP
                </h2>
                <p style={{ margin: "6px 0 0", fontSize: "15px", color: "#6B7280" }}>
                  Fitur opsional dibantu AI. Hanya tampil bila modul menyala dan Anda sudah masuk.
                </p>
              </div>
              <div style={{ background: "#fff", border: "1px solid #E5F1F8", borderRadius: "16px" }}>
                <div style={{ padding: "28px 32px 24px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
                    <label htmlFor="tanya-q" style={{ fontWeight: 600, color: "#142B49", fontSize: "16px" }}>
                      Pertanyaan Anda
                    </label>
                    <span style={{ background: "rgba(107,92,246,.15)", border: "1px solid #6B5CF6", boxSizing: "border-box", color: "#142B49", fontSize: "13px", fontWeight: 600, borderRadius: "4px", padding: "2px 8px" }}>
                      Dibantu AI
                    </span>
                  </div>
                  <textarea id="tanya-q" rows={3} disabled placeholder="Contoh: berapa lama masa berlaku surat keterangan?" style={{ width: "100%", boxSizing: "border-box", border: "1.5px solid #8EBCE6", borderRadius: "12px", padding: "12px 14px", fontFamily: "inherit", fontSize: "17px", lineHeight: "1.5", color: "#263445", resize: "vertical" }}>
                  </textarea>
                  <div style={{ marginTop: "12px", display: "flex", gap: "12px", alignItems: "flex-start", background: "#E5F1F8", border: "1px solid #8EBCE6", borderRadius: "12px", padding: "12px 14px", fontSize: "15px", color: "#142B49" }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "none", marginTop: "2px" }}>
                      <path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3z" />
                    </svg>
                    <span>
                      <strong>
                        Jangan tulis nama, NIK, nomor HP, atau alamat Anda.
                      </strong>
                      {" Sistem tidak bisa menyaring nama dan alamat sebelum pertanyaan dikirim ke AI."}
                    </span>
                  </div>
                  <div style={{ marginTop: "12px", display: "flex", gap: "12px", alignItems: "center", background: "rgba(245,158,11,.15)", border: "1px solid #F59E0B", borderRadius: "12px", padding: "12px 14px", fontSize: "15px", color: "#142B49" }}>
                    <span style={{ flex: "1" }}>
                      <strong>
                        Masuk dulu untuk bertanya.
                      </strong>
                    </span>
                    <Link href="/masuk?ke=/panduan" style={{ display: "inline-flex", alignItems: "center", height: "36px", padding: "0 18px", borderRadius: "999px", background: "#142B49", color: "#fff", fontWeight: 600, fontSize: "14px", textDecoration: "none" }}>
                      Masuk
                    </Link>
                  </div>
                  <button type="button" disabled style={{ opacity: ".5", marginTop: "16px", height: "48px", padding: "0 24px", background: "#142B49", color: "#fff", border: "0", borderRadius: "999px", fontFamily: "inherit", fontWeight: 600, fontSize: "16px", cursor: "pointer" }}>
                    Tanyakan
                  </button>
                </div>
              </div>
            </section>
          ))}
        </div>
        <aside style={{ display: "flex", flexDirection: "column", gap: "20px", position: "sticky", top: "24px" }}>
          {!viewer && (
            <div className="card" style={{ padding: "24px" }}>
              <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "24px", lineHeight: "1.2", letterSpacing: "-0.01em", color: "#142B49" }}>
                Siap mengajukan?
              </h2>
              <p style={{ margin: "10px 0 0", fontSize: "15px" }}>
                Masuk, lalu pilih “Ajukan baru”.
              </p>
              <Link href="/masuk" className="btn" style={{ marginTop: "14px", width: "100%", justifyContent: "center" }}>
                Masuk
              </Link>
            </div>
          )}
          {sopOn && (
            <div style={{ background: "rgba(107,92,246,.15)", border: "1px solid #6B5CF6", borderRadius: "16px", padding: "24px" }}>
              <span style={{ display: "inline-flex", fontWeight: 600, fontSize: "13px", borderRadius: "999px", padding: "2px 11px", background: "#fff", border: "1px solid #6B5CF6", color: "#142B49" }}>
                Dibantu AI
              </span>
              <div style={{ fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "24px", lineHeight: "1.2", color: "#142B49", marginTop: "10px" }}>
                Ada yang belum jelas?
              </div>
              <p style={{ margin: "8px 0 14px", fontSize: "15px" }}>
                Tanya SOP menjawab dari dokumen resmi, lengkap dengan sumbernya.
              </p>
              <a href="#tanya" className="btn btn2">
                {"Buka Tanya SOP "}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#142B49" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </a>
            </div>
          )}
          <div className="card" style={{ padding: "24px" }}>
            <div style={{ fontWeight: 700, color: "#142B49" }}>
              Kanal resmi
            </div>
            <p style={{ margin: "8px 0 0", fontSize: "15px", color: "#263445" }}>
              Loket Dinas Sosial Kota Semarang. Untuk memantau kepesertaan, gunakan juga Mobile JKN.
            </p>
            <p style={{ margin: "8px 0 0", fontSize: "14px", color: "#6B7280" }}>
              [alamat dan jam loket dari SOP]
            </p>
          </div>
        </aside>
      </main>
      <Footer />
    </>
  );
}
