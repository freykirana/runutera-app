import Link from "next/link";
import { GET as bacaIzin } from "@/app/api/cases/[receipt]/grants/route";
import { HeaderSesi } from "@/components/Header";
import { bacaApi } from "@/components/api";
import { jenisBerkas, ukuran } from "@/components/format";
import { type Berkas, type Izin } from "@/components/kasus";
import KartuStatus from "@/components/resi/KartuStatus";
import { BarisBerkas, bacaResi, KepalaResi, TataResi } from "@/components/resi/KepalaResi";
import Riwayat from "@/components/resi/Riwayat";
import { requirePage } from "@/components/sesi";
import Pendamping from "./Pendamping";
import Perbaikan from "./Perbaikan";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const generateMetadata = async ({ params }: PageProps<"/saya/[resi]">) => ({ title: `Resi ${(await params).resi}` });

const keteranganBerkas = (b: Berkas) =>
  b.kind === "asli" ? `Berkas asli · ${jenisBerkas(b.mimeType)} · ${ukuran(b.size)}`
    : b.kind === "salinan" ? "Salinan aman · sudah diperiksa petugas"
      : `Bukti dari petugas · ${jenisBerkas(b.mimeType)} · ${ukuran(b.size)}`;

// Papan WargaResi; keadaan perbaikan WargaResiPerbaikan; keadaan lain WargaResiVariasi
export default async function ResiWarga({ params }: PageProps<"/saya/[resi]">) {
  const { resi } = await params;
  await requirePage(`/saya/${resi}`, ["warga"]);
  const [{ kasus, layanan }, { data: izin }] = await Promise.all([
    bacaResi(resi),
    bacaApi<Izin[], { receipt: string }>(bacaIzin, `/api/cases/${resi}/grants`, { receipt: resi }),
  ]);
  const teks = (k: string) => (typeof kasus.formData?.[k] === "string" ? (kasus.formData[k] as string) : "");

  return (
    <>
      <HeaderSesi active="/saya" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        <KepalaResi kasus={kasus} layanan={layanan} kembali={{ href: "/saya", label: "Kembali ke Halaman saya" }} />
        <TataResi
          utama={<>
            <KartuStatus kasus={kasus} />
            {kasus.stage === "PERLU_PERBAIKAN" && <Perbaikan resi={kasus.receipt} nama={teks("nama")} hp={teks("noHp")} berkas={kasus.files.filter((b) => b.kind === "asli")} />}
            <Riwayat kasus={kasus} />
          </>}
          samping={<>
            <section className="card" style={{ padding: 24 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 20, color: "#142B49" }}>Berkas Anda</h2>
              {kasus.files.length === 0 && <p style={{ margin: "10px 0 0", fontSize: 14, color: "#6B7280" }}>Tidak ada berkas yang dilampirkan.</p>}
              <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
                {kasus.files.map((b) => <BarisBerkas key={b.id} id={b.id} nama={b.filename} keterangan={keteranganBerkas(b)} bisaBuka={b.canOpen} />)}
              </ul></section>
            <Pendamping resi={kasus.receipt} izin={izin} />
            <section className="card" style={{ padding: 24 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 20, color: "#142B49" }}>Ada yang membingungkan?</h2><p style={{ margin: "8px 0 0", fontSize: 15 }}>Baca syarat dan alur layanan, atau tanyakan lewat Tanya SOP bila fitur itu menyala. Jangan menulis data pribadi.</p><Link href="/panduan#tanya" style={{ display: "inline-block", marginTop: 10, fontWeight: 600 }}>Buka Panduan</Link></section>
          </>} />
      </main>
    </>
  );
}
