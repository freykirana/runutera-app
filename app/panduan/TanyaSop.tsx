"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import Notice from "@/components/Notice";
import Pill from "@/components/Pill";

type Guide = { manual: true } | { sopVersion: string; url: string; unitCode: string; requirements: string[] };
type Answer = {
  status: "selesai" | "gagal" | "timed_out" | "mati" | "di_luar_cakupan";
  answer: string | null; reason: string | null; note: string | null; manualPath: string;
  sources: { title: string; url: string; section: string }[];
  channels: { nama: string; keterangan: string; tautan?: string }[];
  guide: Guide;
};

const WAIT_MS = 10_000; // kontrak-api: tautan panduan tampil setelah 10 detik menunggu

export default function TanyaSop({ serviceCode, regionCode, guideUrl }: { serviceCode: string; regionCode: string; guideUrl: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [result, setResult] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setSlow(true), WAIT_MS);
    return () => clearTimeout(t);
  }, [busy]);

  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const question = String(new FormData(e.currentTarget).get("q") ?? "").trim();
    if (!question) return;
    setBusy(true); setSlow(false); setError(null); setResult(null);
    try {
      const res = await fetch("/api/tanya-sop", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, serviceCode, regionCode }),
      });
      if (res.status === 401) { router.push("/masuk?ke=/panduan&alasan=sesi"); return; }
      if (!res.ok) { setError(`Gagal (${res.status}).`); return; }
      setResult(await res.json());
    } catch {
      setError("Tidak dapat menghubungi server. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="tanya" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div>
        <h2 style={{ margin: 0, fontWeight: 600, fontSize: 26, lineHeight: 1.2, letterSpacing: "-0.01em", color: "#142B49" }}>Tanya SOP</h2>
        <p style={{ margin: "6px 0 0", fontSize: 15, color: "#6B7280" }}>Fitur opsional dibantu AI. Hanya tampil bila modul menyala dan Anda sudah masuk.</p>
      </div>
      {/* Kartu dari papan PanduanSOP, tanpa judul "Tanya SOP" kedua */}
      <div className="card" style={{ padding: 24 }}>
        <Notice tone="peringatan">Jangan tulis nama, NIK, nomor HP, atau alamat. Angka panjang disamarkan otomatis, tetapi nama dan alamat tidak.</Notice>
        <form onSubmit={ask}>
          <label className="lbl" htmlFor="q" style={{ marginTop: 14 }}>Pertanyaan Anda</label>
          <textarea id="q" name="q" className="fld" rows={2} maxLength={500} required style={{ height: "auto", padding: "12px 14px" }} />
          <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 14 }}>
            <button type="submit" className="btn" disabled={busy} aria-busy={busy} style={{ height: 38, padding: "0 16px" }}>Tanyakan</button>
            {busy && slow && guideUrl && <a href={guideUrl} target="_blank" rel="noreferrer" style={{ fontSize: 14, fontWeight: 600 }}>Panduan resmi</a>}
          </div>
        </form>
        {error && <Notice tone="galat" style={{ marginTop: 14 }}>{error}</Notice>}
      </div>
      {result && <Hasil r={result} />}
    </section>
  );
}

// Empat keadaan pada papan PanduanSOP
function Hasil({ r }: { r: Answer }) {
  const failed = r.status !== "selesai" && r.status !== "di_luar_cakupan";
  const [pill, title, body] =
    r.status === "di_luar_cakupan" ? [<Pill key="p" tone="peringatan">di luar cakupan</Pill>, "Layanan atau wilayah ini belum didukung", "Tanyakan langsung ke loket instansi terkait."]
    : failed ? [<Pill key="p" tone="galat">{r.status}</Pill>, "Tanya SOP belum bisa menjawab sekarang", "Gunakan panduan di bawah atau tanyakan ke loket."]
    : r.answer ? [<Pill key="p" tone="sukses">selesai</Pill>, "Jawaban dari SOP", r.answer]
    : [<Pill key="p" tone="netral">selesai, tanpa jawaban</Pill>, "Belum ada dasar di SOP", r.reason];

  return (
    <div aria-live="polite">
      <div style={{ marginBottom: 10 }}>{pill}</div>
      <div className="card" style={{ padding: 24, fontSize: 15 }}>
        <div style={{ fontWeight: 600, color: "#142B49" }}>{title}</div>
        <p style={{ margin: "6px 0 0", whiteSpace: "pre-line" }}>{body}</p>
        {r.answer && r.sources.length > 0 && (
          <div style={{ marginTop: 12, fontSize: 14, color: "#6B7280" }}>
            Sumber: {r.sources.map((s, i) => (
              <span key={s.url + i}>{i > 0 && "; "}<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>, bagian {s.section}</span>
            ))}.
          </div>
        )}
        {r.note && <div style={{ marginTop: 12, fontSize: 14, color: "#6B7280" }}>{r.note}</div>}
        {"url" in r.guide && (
          <div style={{ marginTop: 14, border: "1px solid #E5F1F8", borderRadius: 12, padding: "12px 16px" }}>
            <div style={{ fontWeight: 600, color: "#142B49" }}>Panduan resmi</div>
            {r.guide.requirements.length > 0 && (
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 14, color: "#6B7280" }}>
                {r.guide.requirements.map((x) => <li key={x}>{x}</li>)}
              </ul>
            )}
            <div style={{ fontSize: 14, color: "#6B7280", marginTop: 2 }}>
              {failed ? <a href={r.guide.url} target="_blank" rel="noreferrer">{r.manualPath}</a> : <a href={r.guide.url} target="_blank" rel="noreferrer">{r.guide.url}</a>}
              {r.channels.length > 0 && <> · Kanal bantuan: {r.channels.map((c, i) => (
                <span key={c.nama + i}>{i > 0 && ", "}{c.tautan ? <a href={c.tautan} target="_blank" rel="noreferrer">{c.nama}</a> : c.nama}{c.keterangan && ` (${c.keterangan})`}</span>
              ))}</>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
