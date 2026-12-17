import Link from "next/link";
import Logo from "./Logo";
import MenuAkun from "./MenuAkun";
import MenuAnchor from "./MenuAnchor";
import UbahJam from "./UbahJam";
import { getViewer, type Viewer } from "./sesi";

export type HeaderRole = "publik" | "warga" | "pendamping" | "petugas";

// Menu per peran (README desain bagian 3). shortcut: alamat halaman masih tebakan, sesuaikan saat halamannya dibuat.
const MENUS: Record<HeaderRole, { href: string; label: string }[]> = {
  publik: [{ href: "/", label: "Beranda" }, { href: "/panduan", label: "Panduan" }, { href: "/dasbor", label: "Dasbor publik" }],
  warga: [{ href: "/saya", label: "Halaman saya" }, { href: "/ajukan", label: "Ajukan baru" }, { href: "/panduan", label: "Panduan" }],
  pendamping: [{ href: "/pendamping", label: "Kasus yang saya dampingi" }, { href: "/panduan", label: "Panduan" }],
  petugas: [{ href: "/petugas", label: "Antrean" }],
};
const ROLE_LABEL = { warga: "Warga", pendamping: "Pendamping", petugas: "Petugas" };

type Props = { role: "publik"; active: string } | { role: Viewer["role"]; active: string; viewer: Viewer };

// Halaman publik: header peran bila sudah masuk, header publik bila belum
export async function HeaderSesi({ active, beranda }: { active: string; beranda?: boolean }) {
  const v = await getViewer();
  if (!v) return beranda ? <BerandaHeader /> : <Header role="publik" active={active} />;
  return <Header role={v.role} active={active} viewer={v} />;
}

// Semua header menempel di atas saat digulir. z-index 30: di atas isi halaman dan penampung toast (20);
// dropdown menu akun dan panel jam berada di dalam header, jadi ikut di atas isi halaman.
const LEKAT = { position: "sticky", top: 0, zIndex: 30 } as const;

// Header Beranda (papan Beranda): menu anchor dan tombol Masuk putih
const anchor = { color: "#E5F1F8", textDecoration: "none", padding: "6px 0" } as const;
const anchorAktif = { ...anchor, color: "#fff", borderBottom: "2px solid #fff" } as const; // juga dipakai header peran
export function BerandaHeader() {
  return (
    <header className="header-beranda" style={{ ...LEKAT, background: "#142B49", color: "#fff", borderBottom: "1px solid rgba(57,125,184,.3)" }}>
      <div style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px", minHeight: 80, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 32 }}>
        <a href="#beranda" aria-label="Runutera, beranda" style={{ display: "flex", color: "#fff", textDecoration: "none" }}><Logo size={32} /></a>
        <nav style={{ display: "flex", gap: 24, fontSize: 15, fontWeight: 500, flex: 1, whiteSpace: "nowrap", justifyContent: "flex-end" }}>
          <MenuAnchor gaya={anchor} gayaAktif={anchorAktif} />
          <span style={{ width: 1, background: "rgba(142,188,230,.5)" }} />
          <Link href="/dasbor" style={anchor}>Dasbor publik</Link>
          <Link href="/panduan" style={anchor}>Panduan</Link>
        </nav>
        <Link href="/masuk" style={{ color: "#142B49", background: "#fff", textDecoration: "none", borderRadius: 999, padding: "10px 22px", fontSize: 15, fontWeight: 600, whiteSpace: "nowrap" }}>Masuk</Link>
      </div>
    </header>
  );
}

// Header halaman publik lain (papan PanduanBaru): tinggi 72, tombol Masuk bergaris
function PublicHeader({ active }: { active: string }) {
  return (
    <header style={{ ...LEKAT, background: "#142B49", color: "#fff", borderBottom: "1px solid rgba(57,125,184,.3)" }}>
      <div style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px", height: 72, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 36 }}>
        <Link href="/" aria-label="Runutera, beranda" style={{ display: "flex", color: "#fff", textDecoration: "none" }}><Logo /></Link>
        <nav style={{ display: "flex", gap: 28, fontSize: 15, fontWeight: 500, flex: 1, whiteSpace: "nowrap" }}>
          {MENUS.publik.map((m) => {
            const on = m.href === active;
            return (
              <Link key={m.href} href={m.href} aria-current={on ? "page" : undefined}
                style={on ? { ...anchor, color: "#fff", borderBottom: "2px solid #8EBCE6" } : anchor}>
                {m.label}
              </Link>
            );
          })}
        </nav>
        <Link href="/masuk" style={{ color: "#fff", textDecoration: "none", border: "1px solid #8EBCE6", borderRadius: 999, padding: "9px 22px", fontSize: 15, fontWeight: 600, whiteSpace: "nowrap" }}>Masuk</Link>
      </div>
    </header>
  );
}

export default function Header(props: Props) {
  if (props.role === "publik") return <PublicHeader active={props.active} />;
  const menu = MENUS[props.role];
  return (
    <header style={{ ...LEKAT, background: "#142B49", color: "#fff" }}>
      <div style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px", height: 72, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 32 }}>
        <Link href={menu[0].href} aria-label="Runutera, halaman utama" style={{ color: "#fff", textDecoration: "none" }}><Logo /></Link>
        <nav style={{ display: "flex", gap: 28, fontSize: 15, fontWeight: 600, flex: 1, whiteSpace: "nowrap" }}>
          {menu.map((m) => {
            const on = m.href === props.active;
            return (
              <Link key={m.href} href={m.href} aria-current={on ? "page" : undefined}
                style={on ? anchorAktif : anchor}>
                {m.label}
              </Link>
            );
          })}
        </nav>
        <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 14, whiteSpace: "nowrap" }}>
          <span style={{ background: "#E5F1F8", color: "#142B49", border: "1px solid #A06707", fontWeight: 600, borderRadius: 8, padding: "3px 10px" }}>
            Jam simulasi: {props.viewer.jam}
          </span>
          {props.role === "petugas" && <UbahJam now={props.viewer.now} />}
          <MenuAkun nama={props.viewer.nama} email={props.viewer.email} peran={props.role === "petugas" ? `Petugas · ${props.viewer.unit}` : ROLE_LABEL[props.role]} />
        </div>
      </div>
    </header>
  );
}
