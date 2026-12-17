"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import BarisUnggahan, { TAUTAN } from "@/components/BarisUnggahan";
import Notice from "@/components/Notice";
import { toastPerbaikan } from "@/components/perbaikan";
import { PIL, TOMBOL } from "@/components/kasus";
import { pilihBerkas, unggah, type Unggahan } from "@/components/unggah";

// "Kirim perbaikan atas nama pemilik" (papan PendampingResi): POST /api/cases/{receipt}/resubmit.
// Pendamping tidak menerima isian lama, jadi hanya kolom yang diisi yang dikirim; backend menggabungkannya.
// Berkas asli yang dicentang dikirim sebagai replacedFileIds, berkas baru sebagai fileIds.
const PESAN: Record<string, string> = {
  tidak_ada_perubahan: "Belum ada yang diubah.",
  terlalu_banyak_berkas: "Berkas aktif paling banyak 5.",
};

export default function PerbaikanPendamping({ resi, asli }: { resi: string; asli: { id: string; label: string }[] }) {
  const router = useRouter();
  const [baru, setBaru] = useState<Unggahan[]>([]);
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  async function kirim(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const isi = (k: string) => String(f.get(k) ?? "").trim();
    const formData = Object.fromEntries([["nama", isi("nama")], ["noHp", isi("hp")]].filter(([, v]) => v));
    setProses(true);
    setGalat("");
    const res = await fetch(`/api/cases/${resi}/resubmit`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(Object.keys(formData).length ? { formData } : {}),
        ...(isi("catatan") ? { note: isi("catatan") } : {}),
        fileIds: baru.filter((u) => u.id).map((u) => u.id),
        replacedFileIds: f.getAll("ganti").map(String),
      }),
    }).catch(() => null);
    setProses(false);
    if (res?.ok) return toastPerbaikan(), router.refresh();
    const kode = (await res?.json().catch(() => null))?.error ?? "jaringan";
    setGalat(PESAN[kode] ?? `Perbaikan belum terkirim (${kode}). Coba lagi.`);
    toastPerbaikan(kode, PESAN[kode]);
  }

  return (
    <section className="card" style={{ padding: 32 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 26, color: "#142B49" }}>Kirim perbaikan atas nama pemilik</h2>
      <p style={{ margin: "6px 0 0", fontSize: 15, color: "#6B7280" }}>Isi hanya yang perlu diubah; kolom yang dikosongkan tidak berubah. Anda tidak melihat isian lama, jadi tidak ada nilai yang terisi di sini.</p>
      <form onSubmit={kirim} style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}><div><label className="lbl" htmlFor="pn">Nama pemohon (jika perlu diubah)</label><input id="pn" name="nama" className="fld" placeholder="Kosongkan bila tidak berubah" /></div><div><label className="lbl" htmlFor="ph">Nomor HP (jika perlu diubah)</label><input id="ph" name="hp" className="fld mono" placeholder="Kosongkan bila tidak berubah" inputMode="tel" /></div></div>
        <div><label className="lbl" htmlFor="pc">Catatan baru (menggantikan catatan lama)</label><textarea id="pc" name="catatan" className="fld" rows={3} maxLength={2000} style={{ height: "auto", padding: "12px 14px" }} placeholder="Contoh: surat keterangan sudah difoto ulang"></textarea></div>
        <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}><legend className="lbl" style={{ padding: 0 }}>Berkas asli yang bisa diganti <span style={{ fontWeight: 400, color: "#6B7280" }}>(isinya tidak bisa Anda buka)</span></legend>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {asli.map((b) => (
              <label key={b.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", border: "1px solid #E5F1F8", borderRadius: 12, padding: "12px 16px", fontSize: 15, color: "#142B49" }}><span style={{ display: "flex", gap: 10, alignItems: "center" }}><input type="checkbox" name="ganti" value={b.id} style={{ width: 18, height: 18 }} />{b.label}</span><span style={{ fontSize: 14, color: "#6B7280" }}>Nama disamarkan</span></label>
            ))}
          </div></fieldset>
        <div><div className="lbl">Berkas pengganti atau tambahan <span style={{ fontWeight: 400, color: "#6B7280" }}>(aktif paling banyak 5)</span></div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {baru.map((u, i) => (
              <BarisUnggahan key={i} u={u} pemisah=" · " aksi={<button type="button" style={TAUTAN} onClick={() => setBaru((l) => l.filter((_, j) => j !== i))}>Hapus</button>} />
            ))}
          </div>
          <div style={{ marginTop: 10 }}><button type="button" style={{ ...TAUTAN, fontSize: 15 }} disabled={proses} onClick={() => pilihBerkas(async (file) => {
            setProses(true);
            const u = await unggah(file);
            setBaru((l) => [...l, u]);
            setProses(false);
          })}>Tambah berkas</button><span style={{ fontSize: 14, color: "#6B7280" }}> · PDF, JPG, atau PNG, paling besar 4 MB</span></div></div>
        {galat && <Notice tone="galat">{galat}</Notice>}
        <div><button type="submit" disabled={proses} style={{ ...PIL, ...TOMBOL }}>Kirim perbaikan</button></div></form></section>
  );
}
