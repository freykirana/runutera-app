"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { jenisBerkas, ukuran } from "@/components/format";
import type { Berkas, PekerjaanAi } from "@/components/kasus";
import { Galat, kirim, TOMBOL_BLOK, TOMBOL_BLOK2, TOMBOL_KECIL2 } from "@/components/tindakan";
import { kodeServer, toast } from "@/components/Toast";
import { pesanUnggah, pilihBerkas, toastUnggah } from "@/components/unggah";

// Bagian "Berkas" papan PetugasKasus: tiap berkas asli diikuti salinannya, lalu bukti.
// Salinan ditahan baru boleh disetujui setelah petugas mencentang pernyataan pembanding (syarat A02 di kontrak API).
const SARAN = <span style={{ background: "rgba(107,92,246,.15)", border: "1px solid #6B5CF6", boxSizing: "border-box", color: "#142B49", fontSize: 12, fontWeight: 600, borderRadius: 4, padding: "1px 7px", marginLeft: 6 }}>Saran AI</span>;

function keterangan(b: Berkas) {
  if (b.kind === "salinan") return b.copyStatus === "ditahan" ? "Salinan · ditahan, belum bisa dilihat pemilik dan pendamping" : "Salinan · diperiksa, bisa dilihat pemilik dan pendamping";
  const dasar = `${b.kind === "asli" ? "Berkas asli" : "Bukti"} · ${jenisBerkas(b.mimeType)} · ${ukuran(b.size)}`;
  return b.replacedAt ? `${dasar} · sudah diganti pemohon` : dasar;
}

// Baris saran A02 di bawah berkas asli; modul mati = tidak ada pekerjaan = tidak ada baris
function SaranAi({ job }: { job?: PekerjaanAi }) {
  if (!job) return null;
  const r = job.result as { documentType?: string; suggestion?: string; skipped?: unknown } | null;
  if (job.status === "selesai" && r && !r.skipped) return <div style={{ marginTop: 8, fontSize: 14, color: "#263445" }}>{SARAN} {[r.documentType, r.suggestion].filter(Boolean).join(". ")}</div>;
  if (job.status === "antre" || job.status === "berjalan" || job.willRetry) return <div style={{ marginTop: 8, fontSize: 14, color: "#6B7280" }}>Sedang diproses. Muat ulang halaman untuk melihat hasil.</div>;
  return job.manualPath ? <div style={{ marginTop: 8, fontSize: 14, color: "#263445" }}>{job.manualPath}</div> : null;
}

function Tinjau({ b }: { b: Berkas }) {
  const router = useRouter();
  const [cek, setCek] = useState(false);
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  async function tinjau(approved: boolean) {
    setGalat("");
    setProses(true);
    const r = await kirim(`/api/files/${b.id}/review`, { approved });
    setProses(false);
    if (r.kode) {
      setGalat(`Salinan gagal diperbarui (${r.kode}). Coba lagi.`);
      toast({ jenis: "galat", judul: "Salinan belum diperbarui.", isi: "Coba lagi sebentar lagi.", kode: kodeServer(r.kode) });
      return;
    }
    toast(approved
      ? { jenis: "sukses", judul: "Salinan disetujui.", isi: "Pemilik dan pendamping sekarang bisa melihatnya." }
      : { jenis: "sukses", judul: "Salinan ditahan.", isi: "Pemilik dan pendamping tidak bisa melihatnya sampai disetujui." });
    router.refresh();
  }
  return (
    <div style={{ marginTop: 10, border: "1px solid #F59E0B", background: "rgba(245,158,11,.1)", borderRadius: 12, padding: "12px 14px" }}>
      {b.copyStatus === "ditahan" && <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, color: "#142B49" }}><input type="checkbox" checked={cek} onChange={(e) => setCek(e.target.checked)} style={{ marginTop: 3, width: 18, height: 18 }} />Saya sudah membandingkan salinan dengan berkas asli, baris demi baris, dan NIK serta nomor HP sudah tertutup.</label>}
      <div style={{ marginTop: b.copyStatus === "ditahan" ? 10 : 0, display: "flex", gap: 10 }}>
        {b.copyStatus === "ditahan" && <button type="button" disabled={!cek || proses} onClick={() => tinjau(true)} style={{ ...TOMBOL_BLOK, opacity: cek ? 1 : 0.5 }}>Setujui salinan</button>}
        <button type="button" disabled={proses} onClick={() => tinjau(false)} style={TOMBOL_BLOK2}>Tahan kembali</button>
      </div>
      {galat && <div style={{ marginTop: 10 }}><Galat>{galat}</Galat></div>}
    </div>
  );
}

function Baris({ b, job }: { b: Berkas; job?: PekerjaanAi }) {
  return (
    <li style={{ padding: "14px 0", borderTop: "1px solid #E5F1F8" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}><div style={{ minWidth: 0 }}><div style={{ fontWeight: 600, color: "#142B49", wordBreak: "break-all" }}>{b.filename}</div><div style={{ fontSize: 14, color: "#6B7280" }}>{keterangan(b)}</div></div>
        {b.canOpen && <a href={`/api/files/${b.id}`} style={{ fontWeight: 600, fontSize: 14 }}>Buka</a>}</div>
      {b.kind === "asli" && <SaranAi job={job} />}
      {b.kind === "salinan" && <Tinjau b={b} />}
    </li>
  );
}

export default function BerkasPetugas({ resi, berkas, ai }: { resi: string; berkas: Berkas[]; ai: PekerjaanAi[] }) {
  const router = useRouter();
  const [pilihAsli, setPilihAsli] = useState(false);
  const [sumber, setSumber] = useState("");
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  const asli = berkas.filter((b) => b.kind === "asli");
  const aktif = asli.filter((b) => !b.replacedAt);
  const urut = [...asli.flatMap((a) => [a, ...berkas.filter((s) => s.kind === "salinan" && s.sourceId === a.id)]), ...berkas.filter((b) => b.kind === "bukti")];

  function unggah(kind: "salinan" | "bukti", sourceId?: string) {
    pilihBerkas(async (file) => {
      const pesan = pesanUnggah(file);
      if (pesan) return setGalat(pesan), toastUnggah.galat(pesan);
      const body = new FormData();
      body.append("file", file);
      body.append("kind", kind);
      if (sourceId) body.append("sourceId", sourceId);
      setProses(true);
      setGalat("");
      const id = toastUnggah.mulai(file.name);
      const res = await fetch(`/api/cases/${resi}/files`, { method: "POST", body }).catch(() => null);
      setProses(false);
      const kode = res?.ok ? "" : (await res?.json().catch(() => null))?.error ?? "jaringan";
      if (kode) {
        const g = kode === "salinan_sama_dengan_asli" ? "Salinan sama persis dengan berkas asli. Unggah salinan yang NIK dan nomor HP-nya sudah ditutup." : pesanUnggah(file, kode) ?? "";
        return setGalat(g), toastUnggah.galat(g, kode, id);
      }
      toast(kind === "salinan"
        ? { jenis: "sukses", judul: "Salinan terunggah.", isi: "Periksa lalu setujui sebelum pemilik dan pendamping bisa melihatnya." }
        : { jenis: "sukses", judul: "Bukti terunggah.", isi: "Bukti tampil di daftar berkas kasus ini." }, id);
      setPilihAsli(false);
      router.refresh();
    });
  }

  return (
    <section className="card" style={{ padding: 32 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}><h2 style={{ margin: 0, fontFamily: "'Public Sans',system-ui,sans-serif", fontWeight: 600, fontSize: 26, color: "#142B49" }}>Berkas</h2>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" disabled={proses || aktif.length === 0} aria-expanded={pilihAsli} onClick={() => { setSumber(aktif[0]?.id ?? ""); setPilihAsli((p) => !p); }} style={TOMBOL_KECIL2}>Unggah salinan</button>
          <button type="button" disabled={proses} onClick={() => unggah("bukti")} style={TOMBOL_KECIL2}>Unggah bukti</button></div></div>
      {pilihAsli && (
        <div style={{ marginTop: 14, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 220 }}><label className="lbl" htmlFor="sumber">Salinan untuk berkas asli</label><select id="sumber" className="fld" value={sumber} onChange={(e) => setSumber(e.target.value)}>{aktif.map((a) => <option key={a.id} value={a.id}>{a.filename}</option>)}</select></div>
          <button type="button" disabled={proses || !sumber} onClick={() => unggah("salinan", sumber)} style={{ ...TOMBOL_KECIL2, height: 46 }}>Pilih berkas salinan</button>
        </div>
      )}
      {galat && <div style={{ marginTop: 14 }}><Galat>{galat}</Galat></div>}
      {urut.length === 0 && <p style={{ margin: "10px 0 0", fontSize: 14, color: "#6B7280" }}>Tidak ada berkas yang dilampirkan.</p>}
      <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
        {urut.map((b) => <Baris key={b.id} b={b} job={ai.find((j) => j.subjectId === b.id)} />)}
      </ul>
    </section>
  );
}
