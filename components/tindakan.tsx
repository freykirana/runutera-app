import type { CSSProperties, ReactNode } from "react";

// Bagian bersama formulir petugas (papan PetugasAksi, PetugasKasus, PetugasJam)

// Tombol pil kecil (tinggi 38) dan tombol blok (tinggi 44) dari papan; <button> jadi gaya bawaannya dinetralkan
export const TOMBOL_KECIL: CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 10, height: 38, padding: "0 16px", boxSizing: "border-box", borderRadius: 999,
  fontWeight: 600, fontSize: 15, textDecoration: "none", border: "1.5px solid #142B49", background: "#142B49", color: "#fff", whiteSpace: "nowrap",
  fontFamily: "inherit", cursor: "pointer",
};
export const TOMBOL_KECIL2: CSSProperties = { ...TOMBOL_KECIL, background: "transparent", color: "#142B49" };
export const TOMBOL_BLOK: CSSProperties = { ...TOMBOL_KECIL, display: "flex", justifyContent: "center", height: 44, padding: "0 18px" };
export const TOMBOL_BLOK2: CSSProperties = { ...TOMBOL_BLOK, background: "transparent", color: "#142B49" };

// Kotak galat merah dengan ikon segitiga
export function Galat({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div role="alert" style={{ ...style, display: "flex", gap: 10, alignItems: "flex-start", background: "rgba(210,60,60,.12)", border: "1px solid #D23C3C", borderRadius: 12, padding: "10px 14px", fontSize: 14, color: "#142B49" }}>
      <svg style={{ flex: "none", marginTop: 2 }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#B4232C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" /></svg>
      <span>{children}</span>
    </div>
  );
}

// POST JSON ke API; hasilnya data atau kode galat server ("jaringan" bila tidak sampai)
export async function kirim<T = Record<string, unknown>>(url: string, body?: unknown): Promise<{ data: T; kode?: undefined } | { data?: undefined; kode: string }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  return res?.ok ? { data: data as T } : { kode: data?.error ?? (res ? String(res.status) : "jaringan") };
}
