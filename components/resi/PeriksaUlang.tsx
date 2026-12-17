"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { TOMBOL } from "@/components/kasus";
import { kodeServer, toast } from "@/components/Toast";

// Tombol "Periksa ulang": verifikasi sungguhan lewat POST /api/cases/{receipt}/verify, lalu muat ulang data halaman
export default function PeriksaUlang({ resi }: { resi: string }) {
  const router = useRouter();
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");
  async function periksa() {
    setProses(true);
    setGalat("");
    const res = await fetch(`/api/cases/${resi}/verify`, { method: "POST" }).catch(() => null);
    if (res?.ok) {
      toast({ jenis: "sukses", judul: "Riwayat sudah diperiksa.", isi: "Hasilnya tampil di bagian Riwayat." });
      router.refresh();
    } else {
      const kode = (await res?.json().catch(() => null))?.error ?? "jaringan";
      setGalat(`Pemeriksaan gagal (${kode}). Coba lagi.`);
      toast({ jenis: "galat", judul: "Riwayat belum diperiksa.", isi: "Coba lagi sebentar lagi.", kode: kodeServer(kode) });
    }
    setProses(false);
  }
  return (
    <>
      {galat && <span role="alert" style={{ fontSize: 14, color: "#B4232C" }}>{galat}</span>}
      <button type="button" onClick={periksa} disabled={proses} style={{ display: "inline-flex", alignItems: "center", gap: 10, height: 38, padding: "0 16px", boxSizing: "border-box", borderRadius: 999, fontWeight: 600, fontSize: 15, textDecoration: "none", border: "1.5px solid #142B49", background: "transparent", color: "#142B49", whiteSpace: "nowrap", ...TOMBOL }}>
        {proses ? "Memeriksa…" : "Periksa ulang"}
      </button>
    </>
  );
}
