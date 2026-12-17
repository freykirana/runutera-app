"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import KeluarButton from "./KeluarButton";

// Menu akun di header (papan MenuAkun). Papan memakai <details>; di sini tombol pengungkap agar ada
// aria-expanded, Esc, dan klik di luar. Gaya, ukuran, dan ikon disalin dari papan.
const inisial = (nama: string) =>
  nama.split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

const item = { display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, fontSize: 15, textDecoration: "none" } as const;

export default function MenuAkun({ nama, email, peran }: { nama: string; email: string; peran: string }) {
  const [buka, setBuka] = useState(false);
  const akar = useRef<HTMLDivElement>(null);
  const tombol = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!buka) return;
    const luar = (e: PointerEvent) => { if (!akar.current?.contains(e.target as Node)) setBuka(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setBuka(false); tombol.current?.focus(); } }; // preventDefault: toast tidak ikut tertutup
    document.addEventListener("pointerdown", luar);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", luar); document.removeEventListener("keydown", esc); };
  }, [buka]);

  return (
    // Fokus pindah keluar menu dengan Tab: menu ditutup
    <div ref={akar} style={{ position: "relative" }} onBlur={(e) => { if (!akar.current?.contains(e.relatedTarget)) setBuka(false); }}>
      <button ref={tombol} type="button" aria-expanded={buka} aria-controls={id} onClick={() => setBuka((b) => !b)}
        style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 8, background: "rgba(142,188,230,.22)", border: "1px solid #8EBCE6", borderRadius: 999, padding: "3px 12px 3px 3px", color: "#fff", fontWeight: 600, fontSize: 14, fontFamily: "inherit" }}>
        <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: "50%", background: "#8EBCE6", color: "#142B49", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700 }}>{inisial(nama)}</span>{nama}<svg className="chev" style={buka ? { transform: "rotate(180deg)" } : undefined} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div id={id} hidden={!buka} style={{ position: "absolute", right: 0, top: "calc(100% + 8px)", width: 280, background: "#fff", color: "#263445", border: "1px solid #E5F1F8", borderRadius: 12, boxShadow: "0 8px 24px rgba(20,43,73,.18)", padding: 8, zIndex: 30, fontWeight: 400, whiteSpace: "normal" }}>
        <div style={{ padding: "10px 12px 12px" }}><div style={{ fontWeight: 600, color: "#142B49", fontSize: 15 }}>{nama}</div><div style={{ fontSize: 13, color: "#6B7280", marginTop: 2 }}>{email}</div><span style={{ display: "inline-block", marginTop: 8, background: "#E5F1F8", color: "#142B49", fontWeight: 600, borderRadius: 999, padding: "1px 10px", fontSize: 13 }}>{peran}</span></div>
        <div style={{ borderTop: "1px solid #E5F1F8", margin: "0 4px" }}></div>
        <Link href="/kata-sandi" className="akun-item" onClick={() => setBuka(false)} style={{ ...item, marginTop: 6, color: "#142B49", fontWeight: 500 }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#397DB8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2L20 3M16 7l3 3" /></svg>Ubah kata sandi</Link>
        <KeluarButton className="akun-item" style={{ ...item, width: "100%", color: "#B4232C", fontWeight: 600, border: 0, fontFamily: "inherit", cursor: "pointer", textAlign: "left" }}
          ikon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#D23C3C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h11" /></svg>} />
      </div>
    </div>
  );
}
