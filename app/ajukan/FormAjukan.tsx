"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import BarisUnggahan, { TAUTAN as tautan } from "@/components/BarisUnggahan";
import Notice from "@/components/Notice";
import SalinResi from "@/components/SalinResi";
import { PIL, PIL2, TOMBOL } from "@/components/kasus";
import { pilihBerkas, unggah, type Unggahan } from "@/components/unggah";

type Pilihan = { kode: string; nama: string };
const MAKS_BERKAS = 5;
const centang = (
  <svg style={{ flex: "none", marginTop: 3 }} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#22C55E" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" /></svg>
);

export default function FormAjukan({ layanan, wilayah, syarat }: { layanan: Pilihan; wilayah: Pilihan; syarat: string[] }) {
  // Kunci kiriman dibuat sekali per formulir: kirim ulang yang sama mendapat resi yang sama
  const [kunci] = useState(() => crypto.randomUUID());
  const [berkas, setBerkas] = useState<Unggahan[]>([]);
  const [mengunggah, setMengunggah] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [galat, setGalat] = useState("");
  const [resi, setResi] = useState("");

  const terunggah = berkas.filter((b) => b.id);
  const pilih = (ganti?: number) => pilihBerkas(async (f) => {
    setMengunggah(true);
    const u = await unggah(f);
    setBerkas((l) => ganti === undefined ? [...l, u] : l.map((b, i) => (i === ganti ? u : b)));
    setMengunggah(false);
  });

  async function kirim(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const teks = (k: string) => String(f.get(k) ?? "").trim();
    setMengirim(true);
    setGalat("");
    const res = await fetch("/api/cases", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submissionKey: kunci, serviceCode: teks("layanan"), regionCode: teks("wilayah"),
        formData: { nama: teks("nama"), nik: teks("nik"), noHp: teks("hp") },
        note: teks("catatan") || undefined, fileIds: terunggah.map((b) => b.id),
      }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setMengirim(false);
    if (res?.ok) setResi(data.receipt);
    else setGalat(`Permohonan belum terkirim (${data?.error ?? (res ? res.status : "jaringan")}). Periksa isian lalu coba lagi.`);
  }

  if (resi) return (
    <div className="card" style={{ maxWidth: 720, margin: "24px auto 0", padding: 40, textAlign: "center" }}>
      <div style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "rgba(23,132,63,.15)", border: "1px solid #17843F", borderRadius: 999, padding: "4px 14px", fontWeight: 600, fontSize: 14, color: "#142B49" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#17843F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3zM8.5 12l2.5 2.5 4.5-5" /></svg>Permohonan terkirim</div>
      <div style={{ marginTop: 20, fontSize: 15, color: "#6B7280" }}>Nomor resi Anda</div>
      <div className="mono" style={{ marginTop: 6, fontWeight: 700, fontSize: 38, letterSpacing: ".02em", color: "#142B49" }}>{resi}</div>
      <p style={{ margin: "14px auto 0", maxWidth: "30em" }}>Simpan nomor ini. Anda juga bisa membukanya kapan saja dari Halaman saya setelah masuk.</p>
      <div style={{ marginTop: 26, display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
        <Link href={`/saya/${resi}`} style={PIL}>Buka resi</Link>
        <SalinResi resi={resi} />
        <Link href="/saya" style={PIL2}>Ke Halaman saya</Link>
      </div>
    </div>
  );

  return (
    <>
      <div><h1 style={{ margin: 0, fontWeight: 600, fontSize: 28, lineHeight: 1.2, color: "#142B49", letterSpacing: "-0.01em" }}>Ajukan permohonan baru</h1><p style={{ margin: "4px 0 0", fontSize: 15, color: "#6B7280" }}>Isi data, lampirkan berkas, lalu kirim. Nomor resi terbit setelah permohonan terkirim.</p></div>
      <div style={{ marginTop: 28, display: "grid", gridTemplateColumns: "minmax(0,1.6fr) minmax(300px,1fr)", gap: 32, alignItems: "start" }}>
        <form className="card" onSubmit={kirim} style={{ padding: 32, display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            <div><label className="lbl" htmlFor="lay">Layanan</label><select id="lay" name="layanan" className="fld"><option value={layanan.kode}>{layanan.nama}</option></select></div>
            <div><label className="lbl" htmlFor="wil">Wilayah</label><select id="wil" name="wilayah" className="fld"><option value={wilayah.kode}>{wilayah.nama}</option></select></div></div>
          <div><label className="lbl" htmlFor="nm">Nama pemohon</label><input id="nm" name="nama" className="fld" placeholder="" required /></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}><div><label className="lbl" htmlFor="nik">NIK pemohon</label><input id="nik" name="nik" className="fld mono" placeholder="16 digit" inputMode="numeric" required /></div><div><label className="lbl" htmlFor="hp">Nomor HP</label><input id="hp" name="hp" className="fld mono" placeholder="08xxxxxxxxxx" inputMode="tel" required /></div></div>
          <div><label className="lbl" htmlFor="cat">Catatan untuk petugas (opsional)</label><textarea id="cat" name="catatan" className="fld" rows={3} maxLength={2000} style={{ height: "auto", padding: "12px 14px" }} placeholder="Contoh: kepesertaan saya nonaktif sejak Agustus" aria-describedby="cat-catatan"></textarea>
            <div id="cat-catatan" style={{ marginTop: 4, fontSize: 13, color: "#6B7280" }}>Paling banyak 2.000 karakter. Deretan 9 angka atau lebih otomatis disamarkan jadi [disamarkan].</div></div>
          <div><div className="lbl">Berkas yang dilampirkan <span style={{ fontWeight: 400, color: "#6B7280" }}>(paling banyak 5)</span></div><div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {berkas.map((b, i) => (
              <BarisUnggahan key={i} u={b} aksi={b.galat
                ? <button type="button" style={tautan} onClick={() => pilih(i)}>Pilih ulang</button>
                : <button type="button" style={tautan} onClick={() => setBerkas((l) => l.filter((_, j) => j !== i))}>Hapus</button>} />
            ))}
          </div><div style={{ marginTop: 10 }}>
            {terunggah.length < MAKS_BERKAS && <button type="button" style={{ ...tautan, fontSize: 15 }} disabled={mengunggah} onClick={() => pilih()}>{mengunggah ? "Mengunggah…" : "Tambah berkas"}</button>}
            <span style={{ fontSize: 14, color: "#6B7280" }}> · PDF, JPG, atau PNG, paling besar 4 MB per berkas</span></div></div>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: "rgba(245,158,11,.15)", border: "1px solid #F59E0B", borderRadius: 12, padding: "12px 16px", fontSize: 14, color: "#142B49" }}><svg style={{ flex: "none", marginTop: 2 }} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#397DB8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg><span>Nama, NIK, dan nomor HP hanya terlihat oleh Anda dan petugas yang menangani permohonan ini. Pendamping dan halaman publik tidak melihatnya.</span></div>
          {galat && <Notice tone="galat">{galat}</Notice>}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}><button type="submit" disabled={mengirim || mengunggah} style={{ display: "inline-flex", alignItems: "center", height: 48, padding: "0 26px", boxSizing: "border-box", borderRadius: 999, fontWeight: 600, fontSize: 15, textDecoration: "none", border: "1.5px solid #142B49", background: "#142B49", color: "#fff", ...TOMBOL }}>Kirim permohonan</button><Link href="/saya" style={PIL2}>Batal</Link></div>
        </form>
        <aside style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <section className="card" style={{ padding: 24 }}><div style={{ fontWeight: 600, color: "#142B49", fontSize: 18 }}>Sebelum mengirim</div><ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 10, fontSize: 15 }}>
            {syarat.map((s) => <li key={s} style={{ display: "flex", gap: 10 }}>{centang}<span>{s}</span></li>)}
            <li style={{ display: "flex", gap: 10 }}>{centang}<span>Foto berkas dengan jelas, tanpa terpotong.</span></li></ul><p style={{ margin: "12px 0 0", fontSize: 14, color: "#6B7280" }}>Berkas yang diunggah tapi tidak dilampirkan hilang setelah 24 jam.</p></section>
          <section className="card" style={{ padding: 24 }}><div style={{ fontWeight: 600, color: "#142B49", fontSize: 18 }}>Setelah dikirim</div><p style={{ margin: "10px 0 0", fontSize: 15 }}>Anda mendapat nomor resi. Petugas memeriksa berkas, lalu status dan target waktu tampil di Halaman saya. Diterima di Runutera belum berarti diterima instansi.</p></section>
        </aside></div>
    </>
  );
}
