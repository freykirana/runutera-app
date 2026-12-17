"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Duplikat as Pasangan } from "@/components/kasus";
import { kodeServer, toast } from "@/components/Toast";
import { Galat, kirim, TOMBOL_BLOK, TOMBOL_BLOK2, TOMBOL_KECIL2 } from "@/components/tindakan";

const h2 = { margin: 0, fontFamily: "'Public Sans',system-ui,sans-serif", fontWeight: 600, fontSize: 20, color: "#142B49" } as const;

// Kartu "Kemungkinan duplikat" (A04). Hanya tampil bila ada pasangan; keputusan hanya penanda dan boleh dikoreksi.
export function Duplikat({ pasangan }: { pasangan: Pasangan[] }) {
  const router = useRouter();
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  async function putuskan(id: string, decision: "berkaitan" | "berbeda") {
    setGalat("");
    setProses(true);
    const r = await kirim(`/api/duplicates/${id}/decision`, { decision });
    setProses(false);
    if (r.kode) {
      setGalat(`Keputusan gagal disimpan (${r.kode}). Coba lagi.`);
      toast({ jenis: "galat", judul: "Keputusan belum tersimpan.", isi: "Coba lagi sebentar lagi.", kode: kodeServer(r.kode) });
      return;
    }
    toast({ jenis: "sukses", judul: "Keputusan tersimpan.", isi: "Hanya penanda; kedua kasus tidak berubah." });
    router.refresh();
  }
  return (
    <section className="card" style={{ padding: 24 }}><div style={{ display: "flex", alignItems: "center", gap: 6 }}><h2 style={h2}>Kemungkinan duplikat</h2><span style={{ background: "rgba(107,92,246,.15)", border: "1px solid #6B5CF6", boxSizing: "border-box", color: "#142B49", fontSize: 12, fontWeight: 600, borderRadius: 4, padding: "1px 7px", marginLeft: 6 }}>Saran AI</span></div><p style={{ margin: "6px 0 0", fontSize: 14, color: "#6B7280" }}>Muncul bila modul menyala. Keputusan Anda hanya penanda; kedua kasus tidak berubah.</p>
      {pasangan.map((p) => (
        <div key={p.id} style={{ marginTop: 12, border: "1px solid #E5F1F8", borderRadius: 12, padding: 14 }}><div className="mono" style={{ fontWeight: 600, color: "#142B49" }}>{p.receipt}</div><div style={{ fontSize: 14, color: "#6B7280" }}>Alasan: {p.reason.charAt(0).toLowerCase() + p.reason.slice(1)}</div>
          <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {(["berkaitan", "berbeda"] as const).map((d) => (
              <button key={d} type="button" disabled={proses} aria-pressed={p.decision === d} onClick={() => putuskan(p.id, d)} style={p.decision === d ? TOMBOL_BLOK : TOMBOL_BLOK2}>{d === "berkaitan" ? "Berkaitan" : "Berbeda"}</button>
            ))}</div></div>
      ))}
      {galat && <div style={{ marginTop: 12 }}><Galat>{galat}</Galat></div>}
    </section>
  );
}

// Kartu "Integritas riwayat": mencoba lagi checkpoint yang gagal disimpan (POST .../checkpoint)
const HASIL: Record<string, string> = {
  tersimpan: "Checkpoint tersimpan.",
  gagal: "Checkpoint masih gagal disimpan. Coba lagi nanti.",
  rusak: "Riwayat rusak, jadi checkpoint tidak disimpan.",
};
export function Integritas({ resi }: { resi: string }) {
  const router = useRouter();
  const [pesan, setPesan] = useState("");
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  async function simpan() {
    setProses(true);
    setPesan("");
    setGalat("");
    const r = await kirim<{ checkpoint: string }>(`/api/cases/${resi}/checkpoint`);
    setProses(false);
    if (!r.data) {
      setGalat(r.kode === "checkpoint_tidak_tersedia" ? "Penyimpanan checkpoint sedang tidak tersedia. Coba lagi nanti." : `Checkpoint gagal disimpan (${r.kode}). Coba lagi.`);
      toast({ jenis: "galat", judul: "Checkpoint belum tersimpan.", isi: "Perubahan kasus tetap tersimpan. Coba lagi nanti.", kode: kodeServer(r.kode) });
      return;
    }
    setPesan(HASIL[r.data.checkpoint] ?? r.data.checkpoint);
    toast(r.data.checkpoint === "tersimpan"
      ? { jenis: "sukses", judul: "Checkpoint tersimpan.", isi: "Riwayat terlindungi sampai catatan terakhir." }
      : { jenis: "galat", judul: "Checkpoint belum tersimpan.", isi: HASIL[r.data.checkpoint] ?? "Coba lagi nanti." });
    router.refresh();
  }
  return (
    <section className="card" style={{ padding: 24 }}><h2 style={h2}>Integritas riwayat</h2><p style={{ margin: "8px 0 0", fontSize: 14, color: "#6B7280" }}>Bila penyimpanan tanda tangan (checkpoint) gagal setelah sebuah perubahan, perubahan tetap tersimpan dan tombol coba lagi muncul di sini.</p>
      <div style={{ marginTop: 12 }}><button type="button" disabled={proses} onClick={simpan} style={TOMBOL_KECIL2}>Coba simpan checkpoint</button></div>
      {pesan && <p role="status" style={{ margin: "10px 0 0", fontSize: 14, color: "#142B49" }}>{pesan}</p>}
      {galat && <div style={{ marginTop: 12 }}><Galat>{galat}</Galat></div>}
    </section>
  );
}
