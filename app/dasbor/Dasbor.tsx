"use client";

import { useEffect, useState } from "react";
import Notice from "@/components/Notice";

type Data = {
  activeCases: number | null; closedAdministratively: number | null; avgServiceHours: number | null; divisor: number | null;
  slowestStage: { stage: string; avgHours: number; observations: number } | null;
};
type State = { month: string } & ({ kind: "ok"; data: Data } | { kind: "belum_berakhir" } | { kind: "galat"; status: number });

const STAGES: Record<string, string> = {
  DIAJUKAN: "Diajukan", PEMERIKSAAN: "Pemeriksaan", PERLU_PERBAIKAN: "Perlu perbaikan",
  DITERUSKAN: "Diteruskan", HASIL_TERKONFIRMASI: "Hasil terkonfirmasi", DITUTUP_BERALASAN: "Ditutup beralasan",
};
const num = (x: number) => x.toLocaleString("id-ID");
const monthLabel = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const muted = { marginTop: 6, fontSize: 14, color: "#6B7280" } as const;
const EMPTY = "Belum cukup data untuk ditampilkan.";

export default function Dasbor({ months, initial }: { months: string[]; initial: string }) {
  const [month, setMonth] = useState(initial);
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ month, region: "3374", service: "REAKTIVASI_PBI_JKN" });
    fetch(`/api/dashboard?${q}`).then(async (res) => {
      const body = await res.json().catch(() => null);
      if (!live) return;
      if (res.ok) setState({ month, kind: "ok", data: body });
      else if (res.status === 422 && body?.error === "bulan_belum_berakhir") setState({ month, kind: "belum_berakhir" });
      else setState({ month, kind: "galat", status: res.status });
    }, () => live && setState({ month, kind: "galat", status: 0 }));
    return () => { live = false; };
  }, [month]);

  const shown = state?.month === month ? state : null; // jangan tampilkan angka bulan sebelumnya saat memuat
  const d = shown?.kind === "ok" ? shown.data : null;
  const allNull = d && d.activeCases == null && d.closedAdministratively == null && d.avgServiceHours == null && d.slowestStage == null;

  return (
    <>
      <div className="card" style={{ marginTop: 28, padding: 24 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 16 }}>
          <div><label className="lbl" htmlFor="b">Bulan</label>
            <select id="b" className="fld" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select></div>
          <div><label className="lbl" htmlFor="w">Wilayah</label><select id="w" className="fld"><option>Kota Semarang</option></select></div>
          <div><label className="lbl" htmlFor="l">Layanan</label><select id="l" className="fld"><option>Reaktivasi PBI JKN</option></select></div>
        </div>
        {shown?.kind === "belum_berakhir" && (
          <Notice tone="peringatan" large style={{ marginTop: 20 }}>Bulan ini belum berakhir, jadi angkanya belum ditampilkan. Pilih bulan yang sudah berakhir. Bulan bawaan adalah bulan lalu.</Notice>
        )}
        {shown?.kind === "galat" && <Notice tone="galat" style={{ marginTop: 20 }}>Data dasbor gagal dimuat ({shown.status || "jaringan"}). Coba lagi.</Notice>}
        {allNull && (
          <div style={{ marginTop: 20, border: "1px dashed #8EBCE6", borderRadius: 12, padding: 28, textAlign: "center" }}>
            <div style={{ fontWeight: 600, fontSize: 20, color: "#142B49" }}>{EMPTY}</div>
            <p style={{ margin: "6px 0 0", fontSize: 15, color: "#6B7280" }}>Angka hanya tampil bila ada sedikitnya 5 pemohon berbeda. Kalimat ini sama untuk “terlalu sedikit” dan “tidak ada data”.</p>
          </div>
        )}
      </div>

      {d && !allNull && (
        <div aria-live="polite" style={{ marginTop: 24, display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 20 }}>
          <Stat label="Kasus aktif" value={d.activeCases == null ? null : num(d.activeCases)} note="pada akhir bulan" />
          <Stat label="Ditutup beralasan" value={d.closedAdministratively == null ? null : num(d.closedAdministratively)} note="secara administratif" />
          <Stat label="Rata-rata waktu layanan" value={d.avgServiceHours == null ? null : `${num(d.avgServiceHours)} jam`}
            note={`jam kalender, dari ${num(d.divisor ?? 0)} kasus`} />
          <Stat label="Tahap paling lambat" small value={d.slowestStage && (STAGES[d.slowestStage.stage] ?? d.slowestStage.stage)}
            note={d.slowestStage && `rata-rata ${num(d.slowestStage.avgHours)} jam, dari ${num(d.slowestStage.observations)} pengamatan`} />
        </div>
      )}

      <Notice tone="info" large style={{ marginTop: 24 }}>
        Hanya kelompok dengan sedikitnya 5 pemohon berbeda yang dihitung, jadi total bisa lebih kecil dari jumlah sebenarnya. Durasi memakai jam kalender, bukan jam kerja. Hanya bulan yang sudah berakhir yang ditampilkan, supaya angkanya tidak membuka satu kasus.
      </Notice>
    </>
  );
}

// Satu angka yang null (kelompoknya terlalu kecil) memakai kalimat yang sama dengan dasbor kosong
function Stat({ label, value, note, small }: { label: string; value: string | null; note: string | null; small?: boolean }) {
  return (
    <div className="card" style={{ padding: 24 }}>
      <div style={{ fontSize: 14, color: "#6B7280" }}>{label}</div>
      {value == null ? <div style={{ ...muted, color: "#142B49", fontWeight: 600 }}>{EMPTY}</div> : (
        <>
          <div style={{ marginTop: 6, fontWeight: 600, fontSize: small ? 30 : 40, color: "#142B49", lineHeight: 1.1 }}>{value}</div>
          <div style={muted}>{note}</div>
        </>
      )}
    </div>
  );
}
