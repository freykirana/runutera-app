"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import BarisUnggahan, { TAUTAN as tautan } from "@/components/BarisUnggahan";
import Notice from "@/components/Notice";
import { toastPerbaikan } from "@/components/perbaikan";
import { PIL, TOMBOL, type Berkas } from "@/components/kasus";
import { pilihBerkas, unggah, type Unggahan } from "@/components/unggah";

// Bagian "Kirim perbaikan" (papan WargaResiPerbaikan): POST /api/cases/{receipt}/resubmit.
// Hanya kolom yang berubah yang dikirim; backend menggabungkannya dengan isian lama.
const baris = { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", border: "1px solid #E5F1F8", borderRadius: 12, padding: "12px 16px" } as const;
const PESAN: Record<string, string> = {
  tidak_ada_perubahan: "Belum ada yang diubah.",
  terlalu_banyak_berkas: "Berkas aktif paling banyak 5.",
};

export default function Perbaikan({ resi, nama, hp, berkas }: { resi: string; nama: string; hp: string; berkas: Berkas[] }) {
  const router = useRouter();
  const [ganti, setGanti] = useState<Record<string, Unggahan>>({});
  const [tambah, setTambah] = useState<Unggahan[]>([]);
  const [proses, setProses] = useState(false);
  const [galat, setGalat] = useState("");

  const unggahLalu = (simpan: (u: Unggahan) => void) => pilihBerkas(async (f) => {
    setProses(true);
    simpan(await unggah(f));
    setProses(false);
  });

  async function kirim(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const formData: Record<string, string> = {};
    const namaBaru = String(f.get("nama")).trim(), hpBaru = String(f.get("hp")).trim();
    if (namaBaru !== nama) formData.nama = namaBaru;
    if (hpBaru !== hp) formData.noHp = hpBaru;
    const catatan = String(f.get("catatan")).trim();
    const diganti = Object.entries(ganti).filter(([, u]) => u.id);
    setProses(true);
    setGalat("");
    const res = await fetch(`/api/cases/${resi}/resubmit`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(Object.keys(formData).length ? { formData } : {}),
        ...(catatan ? { note: catatan } : {}),
        fileIds: [...diganti.map(([, u]) => u.id), ...tambah.filter((u) => u.id).map((u) => u.id)],
        replacedFileIds: diganti.map(([id]) => id),
      }),
    }).catch(() => null);
    setProses(false);
    if (res?.ok) return toastPerbaikan(), router.refresh();
    const kode = (await res?.json().catch(() => null))?.error ?? "jaringan";
    setGalat(PESAN[kode] ?? `Perbaikan belum terkirim (${kode}). Coba lagi.`);
    toastPerbaikan(kode, PESAN[kode]);
  }

  return (
    <section className="card" style={{ padding: 32 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 26, color: "#142B49" }}>Kirim perbaikan</h2>
      <p style={{ margin: "6px 0 0", fontSize: 15, color: "#6B7280" }}>Isi hanya yang perlu diubah. Kolom yang tidak Anda ubah tetap seperti semula.</p>
      <form onSubmit={kirim} style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}><div><label className="lbl" htmlFor="nm2">Nama pemohon</label><input id="nm2" name="nama" className="fld" placeholder="" defaultValue={nama} /></div><div><label className="lbl" htmlFor="hp2">Nomor HP</label><input id="hp2" name="hp" className="fld mono" placeholder="" defaultValue={hp} inputMode="tel" /></div></div>
        <div><label className="lbl" htmlFor="cat2">Catatan baru (menggantikan catatan lama)</label><textarea id="cat2" name="catatan" className="fld" rows={3} maxLength={2000} style={{ height: "auto", padding: "12px 14px" }} placeholder="Contoh: surat keterangan sudah difoto ulang"></textarea></div>
        <div><div className="lbl">Berkas <span style={{ fontWeight: 400, color: "#6B7280" }}>(aktif paling banyak 5)</span></div><div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {berkas.map((b) => {
            const u = ganti[b.id];
            const batal = () => setGanti((g) => Object.fromEntries(Object.entries(g).filter(([id]) => id !== b.id)));
            if (!u) return (
              <div key={b.id} style={baris}><div><div style={{ fontWeight: 600, color: "#142B49" }}>{b.filename}</div><div style={{ fontSize: 14, color: "#6B7280" }}>Tetap dipakai</div></div>
                <button type="button" style={tautan} disabled={proses} onClick={() => unggahLalu((x) => setGanti((g) => ({ ...g, [b.id]: x })))}>Ganti</button></div>
            );
            return (
              <div key={b.id} style={{ ...baris, border: `1px solid ${u.galat ? "#F0B4B4" : "#F59E0B"}`, background: u.galat ? undefined : "rgba(245,158,11,.08)" }}><div><div style={{ fontWeight: 600, color: "#142B49" }}>{b.filename}</div>
                {u.galat ? <div role="alert" style={{ fontSize: 14, color: "#B4232C" }}>{u.galat}</div> : <div style={{ fontSize: 14, color: "#6B7280" }}>Akan diganti oleh: {u.nama} ({u.ukuran})</div>}</div>
                <button type="button" style={tautan} onClick={batal}>Batal ganti</button></div>
            );
          })}
          {tambah.map((u, i) => (
            <BarisUnggahan key={i} u={u} aksi={<button type="button" style={tautan} onClick={() => setTambah((l) => l.filter((_, j) => j !== i))}>Hapus</button>} />
          ))}
        </div>
          <div style={{ marginTop: 10 }}><button type="button" style={{ ...tautan, fontSize: 15 }} disabled={proses} onClick={() => unggahLalu((u) => setTambah((l) => [...l, u]))}>Tambah atau ganti berkas</button><span style={{ fontSize: 14, color: "#6B7280" }}> · PDF, JPG, atau PNG, paling besar 4 MB</span></div></div>
        {galat && <Notice tone="galat">{galat}</Notice>}
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}><button type="submit" disabled={proses} style={{ ...PIL, ...TOMBOL }}>Kirim perbaikan</button></div></form></section>
  );
}
