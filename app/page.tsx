import Link from "next/link";
import Footer from "@/components/Footer";
import { HeaderSesi } from "@/components/Header";
import LoketKePonsel from "@/components/ilustrasi/LoketKePonsel";
import TandaTerima from "@/components/ilustrasi/TandaTerima";

// Membaca sesi saat diminta (header peran bila sudah masuk), jadi tidak bisa dirender lebih dulu
export const instant = false;

// Isi disalin dari docs/desain/Beranda.dc.html lewat pengubah HTML->JSX: struktur, jarak, dan teks persis papan.
export default function Beranda() {
  return (
    <>
      <HeaderSesi active="/" beranda />
      <main>
        <section id="beranda" style={{ maxWidth: "1280px", margin: "0 auto", padding: "0 40px", boxSizing: "border-box", paddingTop: "64px", paddingBottom: "64px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "48px", alignItems: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
            <h1 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 700, fontSize: "48px", lineHeight: "56px", letterSpacing: "-0.015em", color: "#142B49", textWrap: "balance" }}>
              Pantau berkas pengajuan layanan publik lewat satu nomor resi.
            </h1>
            <p style={{ margin: "0", fontSize: "17px", lineHeight: "28px", maxWidth: "34em" }}>
              Runutera mencatat setiap perpindahan berkas dari pengajuan hingga hasil dikonfirmasi instansi, tanpa perlu datang berulang kali ke loket untuk menanyakan kabar.
            </p>
            <div style={{ display: "flex", gap: "12px", paddingTop: "8px" }}>
              <Link href="/masuk" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", height: "48px", padding: "0 28px", borderRadius: "999px", background: "#142B49", color: "#fff", fontWeight: 600, fontSize: "15px", textDecoration: "none" }}>
                Masuk
              </Link>
              <Link href="/panduan" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", height: "48px", padding: "0 28px", borderRadius: "999px", border: "1.5px solid #142B49", color: "#142B49", fontWeight: 600, fontSize: "15px", textDecoration: "none" }}>
                Baca panduan
              </Link>
            </div>
            <p style={{ margin: "0", fontSize: "13px", lineHeight: "18px", fontWeight: 500, color: "#6B7280" }}>
              Studi kasus demo: reaktivasi PBI JKN di Dinas Sosial Kota Semarang. Akun disediakan tim penyelenggara. Semua data pada situs ini bersifat fiktif.
            </p>
          </div>
          <figure style={{ margin: "0", width: "100%", maxWidth: "540px", justifySelf: "end" }}>
            <TandaTerima />
          </figure>
        </section>
        <section id="datang-sekali" style={{ background: "#fff", borderTop: "1px solid #E5F1F8", borderBottom: "1px solid #E5F1F8" }}>
          <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "0 40px", boxSizing: "border-box", paddingTop: "64px", paddingBottom: "64px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "56px", alignItems: "center" }}>
            <figure style={{ margin: "0", width: "100%", maxWidth: "540px" }}>
              <LoketKePonsel />
            </figure>
            <div>
              <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "36px", lineHeight: "44px", letterSpacing: "-0.01em", color: "#142B49", textWrap: "balance" }}>
                Ajukan dari rumah, pantau setiap langkah.
              </h2>
              <ol style={{ listStyle: "none", margin: "28px 0 0", padding: "0", display: "flex", flexDirection: "column", gap: "20px" }}>
                <li style={{ display: "flex", gap: "16px" }}>
                  <span className="mono" style={{ flex: "none", width: "36px", height: "36px", borderRadius: "50%", background: "#142B49", color: "#fff", fontWeight: 600, fontSize: "17px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    1
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, color: "#142B49", fontSize: "17px" }}>
                      Masuk dan ajukan berkas
                    </div>
                    <div style={{ fontSize: "15px", color: "#6B7280" }}>
                      Isi data, lalu lampirkan foto atau pindaian KK dan surat keterangan. Nomor resi terbit setelah terkirim.
                    </div>
                  </div>
                </li>
                <li style={{ display: "flex", gap: "16px" }}>
                  <span className="mono" style={{ flex: "none", width: "36px", height: "36px", borderRadius: "50%", background: "#397DB8", color: "#fff", fontWeight: 600, fontSize: "17px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    2
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, color: "#142B49", fontSize: "17px" }}>
                      Petugas Dinas Sosial memeriksa
                    </div>
                    <div style={{ fontSize: "15px", color: "#6B7280" }}>
                      Petugas membandingkan salinan dengan berkas asli, lalu menyatakan berkas lengkap.
                    </div>
                  </div>
                </li>
                <li style={{ display: "flex", gap: "16px" }}>
                  <span className="mono" style={{ flex: "none", width: "36px", height: "36px", borderRadius: "50%", background: "#E5F1F8", border: "2px solid #8EBCE6", boxSizing: "border-box", color: "#142B49", fontWeight: 600, fontSize: "17px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    3
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, color: "#142B49", fontSize: "17px" }}>
                      Pantau dari Halaman saya
                    </div>
                    <div style={{ fontSize: "15px", color: "#6B7280" }}>
                      Status, target waktu, dan riwayat tampil kapan saja setelah Anda masuk.
                    </div>
                  </div>
                </li>
              </ol>
            </div>
          </div>
        </section>
        <section id="mengapa" style={{ maxWidth: "1280px", margin: "0 auto", padding: "0 40px", boxSizing: "border-box", paddingTop: "64px", paddingBottom: "64px", display: "grid", gridTemplateColumns: "4fr 8fr", gap: "48px" }}>
          <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "36px", lineHeight: "44px", letterSpacing: "-0.01em", color: "#142B49", textWrap: "balance" }}>
            Mengapa tanda terima kertas saja tidak cukup.
          </h2>
          <div style={{ borderTop: "1px solid #E5F1F8" }}>
            <div style={{ padding: "24px 0", display: "grid", gridTemplateColumns: "1fr 2fr", gap: "24px", alignItems: "baseline", borderBottom: "1px solid #E5F1F8" }}>
              <h3 style={{ margin: "0", fontSize: "16px", lineHeight: "24px", fontWeight: 600, color: "#142B49" }}>
                Berkas berhenti tanpa kabar
              </h3>
              <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px" }}>
                Pemohon sering baru tahu ada berkas kurang setelah datang kembali ke loket. Di Runutera, status langsung berubah menjadi “Menunggu perbaikan dari pemohon” lengkap dengan catatan kekurangannya.
              </p>
            </div>
            <div style={{ padding: "24px 0", display: "grid", gridTemplateColumns: "1fr 2fr", gap: "24px", alignItems: "baseline", borderBottom: "1px solid #E5F1F8" }}>
              <h3 style={{ margin: "0", fontSize: "16px", lineHeight: "24px", fontWeight: 600, color: "#142B49" }}>
                Riwayat perubahan tidak tercatat
              </h3>
              <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px" }}>
                Setiap pembaruan status diberi kode pengaman unik yang saling tersambung dengan catatan sebelumnya. Dengan begitu, siapa pun bisa memastikan riwayat berkas tetap utuh dan tidak pernah diubah diam-diam.
              </p>
            </div>
            <div style={{ padding: "24px 0", display: "grid", gridTemplateColumns: "1fr 2fr", gap: "24px", alignItems: "baseline", borderBottom: "1px solid #E5F1F8" }}>
              <h3 style={{ margin: "0", fontSize: "16px", lineHeight: "24px", fontWeight: 600, color: "#142B49" }}>
                Privasi warga tetap terjaga
              </h3>
              <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px" }}>
                Nama, NIK, dan nomor HP hanya terlihat oleh pemilik kasus dan petugas unitnya. Pendamping yang diberi izin melihat tampilan terbatas, dan dasbor publik hanya memuat angka agregat.
              </p>
            </div>
          </div>
        </section>
        <section id="cara-kerja" style={{ maxWidth: "1280px", margin: "0 auto", padding: "0 40px", boxSizing: "border-box", paddingBottom: "64px" }}>
          <div style={{ maxWidth: "672px", marginBottom: "40px" }}>
            <h2 style={{ margin: "0 0 12px", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "36px", lineHeight: "44px", letterSpacing: "-0.01em", color: "#142B49" }}>
              Empat tahap dari pengajuan hingga hasil.
            </h2>
            <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px", color: "#6B7280" }}>
              Target waktu dihitung hanya pada jam kerja loket Senin sampai Jumat, pukul 07.00 hingga 15.00 WIB (asumsi demo).
            </p>
          </div>
          <div style={{ border: "1px solid #D5DFEA", borderRadius: "16px", background: "#fff", padding: "40px" }}>
            <ol style={{ listStyle: "none", margin: "0", padding: "0", display: "grid", gridTemplateColumns: "repeat(4,1fr)" }}>
              <li style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "20px" }}>
                <div style={{ position: "relative", width: "100%", display: "flex", justifyContent: "center", height: "44px", alignItems: "center" }}>
                  <span style={{ position: "absolute", left: "50%", right: "0", top: "50%", height: "2px", background: "#397DB8" }}>
                  </span>
                  <span className="mono" style={{ position: "relative", width: "44px", height: "44px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: "22px", boxSizing: "border-box", background: "#142B49", color: "#fff" }}>
                    1
                  </span>
                </div>
                <div style={{ padding: "0 16px" }}>
                  <h3 style={{ margin: "0", fontSize: "20px", lineHeight: "28px", fontWeight: 600, color: "#142B49" }}>
                    Diajukan
                  </h3>
                  <p style={{ margin: "8px 0 0", fontSize: "15px", lineHeight: "24px", color: "#6B7280" }}>
                    Warga mengisi data dan melampirkan berkas. Nomor resi berformat RN-XXXX-XXXX-XXX terbit dan jam terima tercatat otomatis.
                  </p>
                </div>
              </li>
              <li style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "20px" }}>
                <div style={{ position: "relative", width: "100%", display: "flex", justifyContent: "center", height: "44px", alignItems: "center" }}>
                  <span style={{ position: "absolute", left: "0", right: "50%", top: "50%", height: "2px", background: "#397DB8" }}>
                  </span>
                  <span style={{ position: "absolute", left: "50%", right: "0", top: "50%", height: "2px", background: "#D5DFEA" }}>
                  </span>
                  <span className="mono" style={{ position: "relative", width: "44px", height: "44px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: "22px", boxSizing: "border-box", background: "#397DB8", color: "#fff" }}>
                    2
                  </span>
                </div>
                <div style={{ padding: "0 16px" }}>
                  <h3 style={{ margin: "0", fontSize: "20px", lineHeight: "28px", fontWeight: 600, color: "#142B49" }}>
                    Pemeriksaan
                  </h3>
                  <p style={{ margin: "8px 0 0", fontSize: "15px", lineHeight: "24px", color: "#6B7280" }}>
                    Petugas membandingkan salinan dengan berkas asli dan menyatakan lengkap. Bila kurang, pemohon diminta memperbaiki.
                  </p>
                </div>
              </li>
              <li style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "20px" }}>
                <div style={{ position: "relative", width: "100%", display: "flex", justifyContent: "center", height: "44px", alignItems: "center" }}>
                  <span style={{ position: "absolute", left: "0", right: "0", top: "50%", height: "2px", background: "#D5DFEA" }}>
                  </span>
                  <span className="mono" style={{ position: "relative", width: "44px", height: "44px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: "22px", boxSizing: "border-box", background: "#E5F1F8", color: "#142B49", border: "2px solid #8EBCE6" }}>
                    3
                  </span>
                </div>
                <div style={{ padding: "0 16px" }}>
                  <h3 style={{ margin: "0", fontSize: "20px", lineHeight: "28px", fontWeight: 600, color: "#142B49" }}>
                    Diteruskan
                  </h3>
                  <p style={{ margin: "8px 0 0", fontSize: "15px", lineHeight: "24px", color: "#6B7280" }}>
                    Dinas Sosial meneruskan berkas ke instansi tujuan beserta bukti penyerahan.
                  </p>
                </div>
              </li>
              <li style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: "20px" }}>
                <div style={{ position: "relative", width: "100%", display: "flex", justifyContent: "center", height: "44px", alignItems: "center" }}>
                  <span style={{ position: "absolute", left: "0", right: "50%", top: "50%", height: "2px", background: "#D5DFEA" }}>
                  </span>
                  <span className="mono" style={{ position: "relative", width: "44px", height: "44px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: "22px", boxSizing: "border-box", background: "#E5F1F8", color: "#142B49", border: "2px solid #8EBCE6" }}>
                    4
                  </span>
                </div>
                <div style={{ padding: "0 16px" }}>
                  <h3 style={{ margin: "0", fontSize: "20px", lineHeight: "28px", fontWeight: 600, color: "#142B49" }}>
                    Hasil terkonfirmasi
                  </h3>
                  <p style={{ margin: "8px 0 0", fontSize: "15px", lineHeight: "24px", color: "#6B7280" }}>
                    Hasil tampil setelah instansi mengonfirmasinya lewat bukti yang dicatat petugas.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>
        <section id="transparansi" style={{ background: "rgba(229,241,248,.6)", borderTop: "1px solid #E5F1F8" }}>
          <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "0 40px", boxSizing: "border-box", paddingTop: "64px", paddingBottom: "64px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "48px", alignItems: "start" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "34px", letterSpacing: "-0.01em", color: "#142B49" }}>
                Dibuat supaya bisa diperiksa.
              </h2>
              <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px", maxWidth: "36em" }}>
                Setiap baris riwayat dihitung dengan hash SHA-256 yang terhubung ke catatan sebelumnya. Jika ada satu catatan yang diubah di luar alur resmi, status langsung berubah menjadi “Riwayat rusak”.
              </p>
              <div className="mono" style={{ background: "#fff", border: "1px solid #8EBCE6", borderRadius: "16px", padding: "20px", fontSize: "13px", color: "#142B49", display: "flex", flexDirection: "column", gap: "8px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ color: "#6B7280" }}>
                    09:14 WIB · Diterima di aplikasi
                  </span>
                  <span>
                    #a8f3...91c2
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ color: "#6B7280" }}>
                    09:19 WIB · Salinan disetujui
                  </span>
                  <span>
                    #4d7e...02b4
                  </span>
                </div>
              </div>
            </div>
            <div style={{ background: "#fff", border: "1px solid #8EBCE6", borderRadius: "16px", padding: "32px", display: "flex", flexDirection: "column", gap: "20px" }}>
              <h2 style={{ margin: "0", fontFamily: "var(--font-public-sans),system-ui,sans-serif", fontWeight: 600, fontSize: "26px", lineHeight: "34px", letterSpacing: "-0.01em", color: "#142B49" }}>
                Lihat gambaran layanan tanpa masuk.
              </h2>
              <p style={{ margin: "0", fontSize: "15px", lineHeight: "24px" }}>
                Dasbor publik menampilkan angka agregat per bulan yang sudah berakhir: kasus aktif, ditutup beralasan, rata-rata waktu layanan, dan tahap paling lambat. Tanpa nama, NIK, atau nomor resi.
              </p>
              <div>
                <Link href="/dasbor" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", height: "44px", padding: "0 24px", borderRadius: "999px", background: "#142B49", color: "#fff", fontWeight: 600, fontSize: "15px", textDecoration: "none" }}>
                  Buka dasbor publik
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
