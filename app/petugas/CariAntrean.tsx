"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { jamSingkat } from "@/components/format";
import { TAHAP } from "@/components/kasus";
import { kirim } from "@/components/tindakan";

// Kepala antrean dengan kolom cari (papan Petugas) dan hasil pencarian (papan PetugasCari).
// Kata kunci dikirim lewat POST /api/queue/search, tidak lewat alamat halaman, karena bisa berupa NIK atau nomor HP.
type Hasil = { receipt: string; stage: string; createdAt: string };
type Cari = { kata: string; hasil: Hasil[] } | { kata: string; pendek: true } | { kata: string; galat: string };

const kaki = { display: "inline-flex", alignItems: "center", height: 46, padding: "0 24px", boxSizing: "border-box", borderRadius: 999, fontWeight: 600, fontSize: 15, textDecoration: "none", border: "1.5px solid #142B49", background: "#142B49", color: "#fff", fontFamily: "inherit", cursor: "pointer" } as const;
const kartu = (judul: string, teks: string) => <div className="card" style={{ padding: 24 }}><div style={{ fontWeight: 600, color: "#142B49" }}>{judul}</div><p style={{ margin: "8px 0 0", fontSize: 15 }}>{teks}</p></div>;

export default function CariAntrean({ unit, children }: { unit: string; children: ReactNode }) {
  const [kata, setKata] = useState("");
  const [cari, setCari] = useState<Cari | null>(null);
  const [proses, setProses] = useState(false);

  async function kirimCari(e: React.FormEvent) {
    e.preventDefault();
    setProses(true);
    const r = await kirim<Hasil[]>("/api/queue/search", { query: kata });
    setProses(false);
    setCari(r.data ? { kata, hasil: r.data } : r.kode === "data_tidak_valid" ? { kata, pendek: true } : { kata, galat: r.kode });
  }

  const formulir = (
    <form onSubmit={kirimCari} role="search" style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
      <div><label htmlFor="cari" className="lbl">Cari di unit Anda</label><div style={{ position: "relative" }}><input id="cari" className="fld" style={{ width: 420, paddingLeft: 42 }} placeholder="Nomor resi, nama, NIK, atau nomor HP" value={kata} onChange={(e) => setKata(e.target.value)} /><span style={{ position: "absolute", left: 12, top: 12 }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg></span></div></div>
      <button type="submit" disabled={proses} style={kaki}>Cari</button>
    </form>
  );

  if (!cari) return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "16px 32px", alignItems: "flex-end", justifyContent: "space-between" }}>
        <div><h1 style={{ margin: 0, fontWeight: 600, fontSize: 28, lineHeight: 1.2, color: "#142B49", letterSpacing: "-0.01em" }}>Antrean berkas</h1><p style={{ margin: "4px 0 0", fontSize: 15, color: "#6B7280" }}>Kasus di unit {unit}. Kasus unit lain tidak tampil di sini.</p></div>
        {formulir}</div>
      {children}
    </>
  );

  const hasil = "hasil" in cari ? cari.hasil : [];
  return (
    <>
      <button type="button" onClick={() => { setCari(null); setKata(""); }} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 15, fontWeight: 500, color: "#397DB8", background: "none", border: 0, padding: 0, fontFamily: "inherit", cursor: "pointer" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>Kembali ke antrean</button>
      <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: "16px 32px", alignItems: "flex-end", justifyContent: "space-between" }}><div><h1 style={{ margin: 0, fontWeight: 600, fontSize: 28, lineHeight: 1.2, color: "#142B49", letterSpacing: "-0.01em" }}>Hasil pencarian</h1><p style={{ margin: "4px 0 0", fontSize: 15, color: "#6B7280" }}>Mencari nama, NIK, atau nomor HP hanya di unit Anda. Spasi dan tanda baca diabaikan.</p></div>{formulir}</div>
      {hasil.length > 0 && (
        <div className="card" style={{ marginTop: 24, overflow: "hidden" }}><table style={{ width: "100%", borderCollapse: "collapse" }}><thead><tr><th scope="col">Nomor resi</th><th scope="col">Tahap</th><th scope="col">Diajukan</th><th scope="col"><span style={{ position: "absolute", left: -9999 }}>Buka</span></th></tr></thead><tbody>
          {hasil.map((k) => (
            <tr key={k.receipt}><td className="mono" style={{ fontWeight: 600 }}><Link href={`/petugas/kasus/${k.receipt}`} style={{ color: "#142B49", textDecoration: "none" }}>{k.receipt}</Link></td><td>{TAHAP[k.stage] ?? k.stage}</td><td style={{ color: "#6B7280" }}>{jamSingkat(k.createdAt)}</td><td style={{ textAlign: "right" }}><Link href={`/petugas/kasus/${k.receipt}`} style={{ fontWeight: 600, textDecoration: "none" }}>Buka</Link></td></tr>
          ))}
        </tbody></table></div>
      )}
      {hasil.length === 0 && (
        <div role="status" style={{ marginTop: 28, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          {"pendek" in cari ? kartu("Kata kunci terlalu pendek", "Tulis paling sedikit 3 dan paling banyak 100 karakter.")
            : "galat" in cari ? kartu("Pencarian gagal", `Server menjawab ${cari.galat}. Coba lagi.`)
              : kartu("Tidak ada hasil", "Tidak ada kasus di unit Anda yang cocok. Kasus unit lain tidak dapat dicari dari sini.")}
        </div>
      )}
    </>
  );
}
