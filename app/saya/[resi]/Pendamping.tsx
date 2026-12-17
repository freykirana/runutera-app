"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import Pill from "@/components/Pill";
import { tanggal } from "@/components/format";
import { PIL, TOMBOL, type Izin } from "@/components/kasus";
import { kodeServer, toast, type IsiToast } from "@/components/Toast";

// Bagian Pendamping (papan WargaResi): POST dan DELETE /api/cases/{receipt}/grants
const LENCANA = { aktif: ["sukses", "Aktif"], dicabut: ["galat", "Dicabut"], kedaluwarsa: ["peringatan", "Kedaluwarsa"] } as const;
const keterangan = (g: Izin) =>
  g.status === "aktif" ? `Berlaku sampai ${tanggal(g.expiresAt)}` : g.status === "dicabut" ? `Dicabut ${tanggal(g.revokedAt!)}` : `Berakhir ${tanggal(g.expiresAt)}`;
const PESAN: Record<string, string> = {
  bukan_pendamping: "Email itu bukan akun pendamping.",
  data_tidak_valid: "Periksa email dan waktu berlaku. Waktunya harus di masa depan.",
};

export default function Pendamping({ resi, izin }: { resi: string; izin: Izin[] }) {
  const router = useRouter();
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  // berhasil: toast sukses setelah backend menjawab; gagal: judul galat untuk toast, pesan tetap di bawah isian
  async function minta(url: string, init: RequestInit, berhasil: IsiToast, gagal: string) {
    setProses(true);
    setGalat("");
    const res = await fetch(url, init).catch(() => null);
    setProses(false);
    if (res?.ok) return toast(berhasil), router.refresh(), true;
    const kode = (await res?.json().catch(() => null))?.error ?? "jaringan";
    setGalat(PESAN[kode] ?? `Belum berhasil (${kode}). Coba lagi.`);
    toast({ jenis: "galat", judul: gagal, isi: PESAN[kode] ?? "Coba lagi sebentar lagi.", kode: kodeServer(kode, kode in PESAN) });
    return false;
  }

  async function beri(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const sampai = new Date(String(f.get("sampai"))); // datetime-local dibaca sebagai waktu lokal peramban
    if (isNaN(sampai.getTime())) return setGalat(PESAN.data_tidak_valid);
    const ok = await minta(`/api/cases/${resi}/grants`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: String(f.get("email")).trim(), expiresAt: sampai.toISOString() }),
    }, { jenis: "sukses", judul: "Izin diberikan.", isi: "Pendamping bisa membuka kasus ini sampai waktu yang Anda pilih." }, "Izin belum diberikan.");
    if (ok) form.reset();
  }

  return (
    <section className="card" style={{ padding: 24 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 20, color: "#142B49" }}>Pendamping</h2>
      <p style={{ margin: "6px 0 0", fontSize: 14, color: "#6B7280" }}>Beri izin sementara kepada relawan atau keluarga yang sudah punya akun pendamping. Mereka hanya melihat salinan aman, tanpa NIK dan HP, dan dapat mengirim perbaikan.</p>
      <form onSubmit={beri} style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 12 }}>
        <div><label className="lbl" htmlFor="em">Email pendamping</label><input id="em" name="email" type="email" className="fld" placeholder="nama@contoh.id" required /></div>
        <div><label className="lbl" htmlFor="exp">Izin berlaku sampai</label><input id="exp" name="sampai" type="datetime-local" className="fld" required aria-describedby="exp-catatan" /><div id="exp-catatan" style={{ marginTop: 4, fontSize: 13, color: "#6B7280" }}>Harus waktu di masa depan.</div></div>
        {galat && <div role="alert" style={{ fontSize: 14, color: "#B4232C" }}>{galat}</div>}
        <button type="submit" disabled={proses} style={{ ...PIL, ...TOMBOL }}>Beri izin</button></form>
      <ul style={{ listStyle: "none", margin: "18px 0 0", padding: 0 }}>
        {izin.map((g) => (
          <li key={g.grantId} style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", padding: "12px 0", borderTop: "1px solid #E5F1F8" }}>
            <div style={{ minWidth: 0 }}><div style={{ fontWeight: 600, color: "#142B49", wordBreak: "break-all" }}>{g.email}</div><div style={{ fontSize: 14, color: "#6B7280" }}>{keterangan(g)}</div></div>
            <div style={{ display: "flex", gap: 14, alignItems: "center", whiteSpace: "nowrap" }}>
              <Pill tone={LENCANA[g.status][0]}>{LENCANA[g.status][1]}</Pill>
              {g.status === "aktif" && (
                <button type="button" disabled={proses} onClick={() => minta(`/api/cases/${resi}/grants/${g.grantId}`, { method: "DELETE" }, { jenis: "sukses", judul: "Izin dicabut.", isi: "Pendamping tidak bisa lagi membuka kasus ini." }, "Izin belum dicabut.")}
                  style={{ fontWeight: 600, fontSize: 14, color: "#B4232C", background: "none", border: 0, padding: 0, textDecoration: "underline", ...TOMBOL }}>Cabut izin</button>
              )}
            </div>
          </li>
        ))}
      </ul></section>
  );
}
