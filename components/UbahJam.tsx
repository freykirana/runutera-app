"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { jamSingkat, tanggalJam } from "./format";
import { kodeServer, toast } from "./Toast";
import { Galat, TOMBOL_KECIL, TOMBOL_KECIL2 } from "./tindakan";

// Tombol "Ubah jam" dan panel jam simulasi (papan PetugasJam). Panel menempel di header (posisi relatif ke header),
// isi halaman diredupkan selama panel terbuka. Hanya maju: mundur ditolak server 409 jam_tidak_boleh_mundur.
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

// "3 Nov 2026, 14.00" (WIB) -> ISO UTC; null bila bentuknya lain
export function bacaJam(teks: string) {
  const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4}),? (\d{1,2})[.:](\d{2})$/.exec(teks.trim());
  const bulan = m ? BULAN.findIndex((b) => b.toLowerCase() === m[2].toLowerCase()) : -1;
  // tanggal yang tidak ada (31 Nov) bergeser bulan: tolak
  if (!m || bulan < 0 || +m[4] > 23 || +m[5] > 59 || new Date(Date.UTC(+m[3], bulan, +m[1])).getUTCMonth() !== bulan) return null;
  return new Date(Date.UTC(+m[3], bulan, +m[1], +m[4] - 7, +m[5])).toISOString(); // WIB = UTC+7
}

export default function UbahJam({ now }: { now: string }) {
  const router = useRouter();
  const [buka, setBuka] = useState(false);
  const [nilai, setNilai] = useState(jamSingkat(now));
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  const tombol = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    document.body.classList.toggle("jam-buka", buka);
    if (!buka) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); tutup(); } }; // preventDefault: toast tidak ikut tertutup
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("keydown", esc); document.body.classList.remove("jam-buka"); };
  }, [buka]);

  function tutup() { setBuka(false); setGalat(""); tombol.current?.focus(); }

  async function majukan(e: React.FormEvent) {
    e.preventDefault();
    const iso = bacaJam(nilai);
    if (!iso) return setGalat("Tulis waktu seperti 3 Nov 2026, 14.00.");
    // Batas minimum: jam sekarang + 1 menit (kolom teks sesuai papan, jadi diperiksa di sini; server tetap memeriksa)
    if (Date.parse(iso) < Date.parse(now) + 60_000) return setGalat(`Jam tidak boleh mundur. Pilih waktu setelah ${jamSingkat(now)}.`);
    setProses(true);
    setGalat("");
    const res = await fetch("/api/sim-clock", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ now: iso }) }).catch(() => null);
    const kode = res?.ok ? "" : (await res?.json().catch(() => null))?.error ?? "jaringan";
    setProses(false);
    if (kode) {
      const g = kode === "jam_tidak_boleh_mundur" ? `Jam tidak boleh mundur. Pilih waktu setelah ${jamSingkat(now)}.` : `Jam gagal diubah (${kode}). Coba lagi.`;
      setGalat(g);
      toast({ jenis: "galat", judul: "Jam belum diubah.", isi: g, kode: kodeServer(kode, kode === "jam_tidak_boleh_mundur") });
      return;
    }
    toast({ jenis: "sukses", judul: "Jam simulasi dimajukan.", isi: "Target waktu semua kasus dihitung dengan jam baru." });
    setBuka(false);
    router.refresh();
  }

  return (
    <>
      <button ref={tombol} type="button" aria-expanded={buka} aria-controls={id} onClick={() => (buka ? tutup() : (setNilai(jamSingkat(now)), setBuka(true)))}
        style={{ color: "#fff", fontWeight: 600, border: "1px solid #8EBCE6", borderRadius: 999, padding: "3px 12px", background: "transparent", fontSize: 14, fontFamily: "inherit", cursor: "pointer", textDecoration: "underline" }}>Ubah jam</button>
      {buka && (
        <form id={id} onSubmit={majukan} style={{ position: "absolute", right: 40, top: 64, width: 400, background: "#fff", color: "#263445", border: "1px solid #E5F1F8", borderRadius: 16, boxShadow: "0 8px 30px rgba(20,43,73,.18)", padding: 22, zIndex: 5, boxSizing: "border-box", whiteSpace: "normal" }}>
          <div style={{ fontWeight: 600, color: "#142B49", fontSize: 18 }}>Jam simulasi</div>
          <p style={{ margin: "6px 0 0", fontSize: 14, color: "#6B7280" }}>Untuk demo. Jam ini dipakai menghitung target waktu semua kasus, dan hanya bisa dimajukan.</p>
          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 12 }}>
            <div><div className="lbl">Sekarang</div><div style={{ fontWeight: 600, color: "#142B49" }}>{tanggalJam(now)}</div></div>
            <div><label className="lbl" htmlFor={`${id}-jm`}>Majukan ke</label><input id={`${id}-jm`} className="fld mono" value={nilai} onChange={(e) => setNilai(e.target.value)} autoFocus /></div>
            {galat && <Galat>{galat}</Galat>}
            <div style={{ display: "flex", gap: 10 }}>
              <button type="submit" disabled={proses} style={TOMBOL_KECIL}>Majukan jam</button>
              <button type="button" onClick={tutup} style={TOMBOL_KECIL2}>Tutup</button>
            </div>
          </div>
        </form>
      )}
    </>
  );
}
