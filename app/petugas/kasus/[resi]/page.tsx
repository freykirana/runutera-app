import { HeaderSesi } from "@/components/Header";
import Pill from "@/components/Pill";
import { LENCANA_TAHAP, LENCANA_TENGGAT, TAHAP } from "@/components/kasus";
import KartuStatus from "@/components/resi/KartuStatus";
import { bacaResi, KepalaResi, TataResi } from "@/components/resi/KepalaResi";
import Riwayat from "@/components/resi/Riwayat";
import { requirePage } from "@/components/sesi";
import { DEFAULT_FOLLOW_UP } from "@/lib/escalation-templat";
import BerkasPetugas from "./BerkasPetugas";
import { Duplikat, Integritas } from "./Samping";
import Tindakan from "./Tindakan";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const generateMetadata = async ({ params }: PageProps<"/petugas/kasus/[resi]">) => ({ title: `Resi ${(await params).resi}` });

const h2 = { margin: 0, fontFamily: "'Public Sans',system-ui,sans-serif", fontWeight: 600, fontSize: 26, color: "#142B49" } as const;
// NIK dan nomor HP dikelompokkan per 4 angka, seperti papan; spasi, strip, dan tanda lain dibuang dulu
const empat = (v: string) => v.replace(/\D/g, "").replace(/(\d{4})(?=\d)/g, "$1 ");

function Baris({ label, isi, mono }: { label: string; isi: string; mono?: boolean }) {
  return <div style={{ padding: "12px 0", borderTop: "1px solid #E5F1F8", display: "grid", gridTemplateColumns: "150px minmax(0,1fr)", gap: 12 }}><div style={{ fontSize: 14, color: "#6B7280" }}>{label}</div><div style={{ fontWeight: 600, color: "#142B49", fontFamily: mono ? "IBM Plex Mono,monospace" : undefined }}>{isi}</div></div>;
}

// Papan PetugasKasus; formulir tindakan dari papan PetugasAksi tampil di panel samping
export default async function KasusPetugas({ params }: PageProps<"/petugas/kasus/[resi]">) {
  const { resi } = await params;
  await requirePage(`/petugas/kasus/${resi}`, ["petugas"]);
  const { kasus } = await bacaResi(resi, false);
  const isian = (k: string) => (typeof kasus.formData?.[k] === "string" ? (kasus.formData[k] as string) : "");
  const [tone, tenggat] = LENCANA_TENGGAT[kasus.deadline.status];

  return (
    <>
      <HeaderSesi active="/petugas" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        <KepalaResi kasus={kasus} kembali={{ href: "/petugas", label: "Kembali ke antrean" }}
          kanan={<div style={{ display: "flex", gap: 10, alignItems: "center" }}><Pill tone={LENCANA_TAHAP[kasus.stage] ?? "netral"}>{TAHAP[kasus.stage] ?? kasus.stage}</Pill><Pill tone={tone}>{tenggat}</Pill></div>} />
        <TataResi
          utama={<>
            <KartuStatus kasus={kasus} petugas />
            <section className="card" style={{ padding: 32 }}><h2 style={h2}>Data pemohon</h2><p style={{ margin: "6px 0 14px", fontSize: 14, color: "#6B7280" }}>Hanya terlihat oleh pemilik kasus dan petugas unit ini.</p>
              <Baris label="Nama" isi={isian("nama") || "—"} />
              <Baris label="NIK" isi={empat(isian("nik")) || "—"} mono />
              <Baris label="Nomor HP" isi={empat(isian("noHp")) || "—"} mono />
              <Baris label="Catatan pemohon" isi={kasus.note || "—"} /></section>
            <BerkasPetugas resi={kasus.receipt} berkas={kasus.files} ai={(kasus.aiJobs ?? []).filter((j) => j.module === "A02")} />
            <Riwayat kasus={kasus} petugas />
          </>}
          samping={<>
            <Tindakan kasus={kasus} templat={DEFAULT_FOLLOW_UP} />
            {(kasus.duplicates ?? []).length > 0 && <Duplikat pasangan={kasus.duplicates!} />}
            <Integritas resi={kasus.receipt} />
          </>} />
      </main>
    </>
  );
}
