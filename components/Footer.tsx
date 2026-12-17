import Link from "next/link";
import Logo from "./Logo";

// Footer publik (papan Beranda dan PanduanBaru)
export default function Footer() {
  return (
    <footer style={{ background: "#142B49", color: "#fff", marginTop: "auto" }}>
      <div style={{ maxWidth: 1280, margin: "0 auto", padding: "36px 40px", boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 32, fontSize: 13 }}>
        <Logo />
        <span style={{ color: "#8EBCE6" }}>Purwarupa pelacak pengajuan layanan publik. Kasus demo Dinsos Kota Semarang. Data bersifat fiktif.</span>
        <span style={{ display: "flex", gap: 24, fontSize: 14, fontWeight: 600, whiteSpace: "nowrap" }}>
          <Link href="/panduan" style={{ color: "#fff" }}>Panduan</Link>
          <Link href="/dasbor" style={{ color: "#fff" }}>Dasbor publik</Link>
          <Link href="/masuk" style={{ color: "#fff" }}>Masuk</Link>
        </span>
      </div>
    </footer>
  );
}
