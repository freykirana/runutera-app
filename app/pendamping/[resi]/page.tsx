import { HeaderSesi } from "@/components/Header";
import { jenisBerkas } from "@/components/format";
import KartuStatus from "@/components/resi/KartuStatus";
import { BarisBerkas, bacaResi, KepalaResi, TataResi } from "@/components/resi/KepalaResi";
import Riwayat from "@/components/resi/Riwayat";
import { requirePage } from "@/components/sesi";
import PerbaikanPendamping from "./PerbaikanPendamping";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const generateMetadata = async ({ params }: PageProps<"/pendamping/[resi]">) => ({ title: `Resi ${(await params).resi}` });

// Papan PendampingResi: tampilan terbatas. Isinya hanya yang dikirim backend untuk pendamping berizin aktif
// (tanpa formData dan catatan; berkas asli bernama generik tanpa hak buka; salinan yang sudah diperiksa). Tanpa izin = 404.
export default async function ResiPendamping({ params }: PageProps<"/pendamping/[resi]">) {
  const { resi } = await params;
  await requirePage(`/pendamping/${resi}`, ["pendamping"]);
  const { kasus, layanan } = await bacaResi(resi);
  // Berkas asli yang masih aktif; backend sudah mengganti namanya untuk pendamping ("Berkas asli 1", ...)
  const asli = kasus.files.filter((b) => b.kind === "asli" && !b.replacedAt).map((b) => ({ id: b.id, label: `${b.filename} · ${jenisBerkas(b.mimeType)}` }));
  const salinan = kasus.files.filter((b) => b.kind === "salinan");
  const kecil = { margin: "10px 0 0", fontSize: 14, color: "#6B7280" } as const;

  return (
    <>
      <HeaderSesi active="/pendamping" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        <KepalaResi kasus={kasus} layanan={layanan} kembali={{ href: "/pendamping", label: "Kembali ke kasus yang saya dampingi" }} />
        <TataResi
          utama={<>
            <KartuStatus kasus={kasus} pendamping />
            {kasus.stage === "PERLU_PERBAIKAN" && <PerbaikanPendamping resi={kasus.receipt} asli={asli} />}
            <Riwayat kasus={kasus} pendamping />
          </>}
          samping={<>
            <section className="card" style={{ padding: 24 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 20, color: "#142B49" }}>Tampilan terbatas</h2><p style={{ margin: "8px 0 0", fontSize: 15 }}>Sebagai pendamping, Anda tidak melihat:</p>
              <ul style={{ margin: "8px 0 0", paddingLeft: 20, fontSize: 15, display: "flex", flexDirection: "column", gap: 4 }}><li>nama, NIK, dan nomor HP pemohon</li><li>isian formulir</li><li>isi berkas asli dan salinan yang masih ditahan petugas</li></ul><p style={{ margin: "10px 0 0", fontSize: 15 }}>Berkas asli tetap tercantum sebagai daftar agar bisa diganti, tetapi tidak bisa dibuka dan namanya disamarkan.</p>
              <p style={kecil}>Izin bisa dicabut pemilik kapan saja; setelah itu kasus ini tidak lagi bisa dibuka.</p></section>
            <section className="card" style={{ padding: 24 }}><h2 style={{ margin: 0, fontWeight: 600, fontSize: 20, color: "#142B49" }}>Salinan yang sudah diperiksa</h2>
              {salinan.length === 0 && <p style={kecil}>Belum ada salinan yang sudah diperiksa petugas.</p>}
              <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
                {salinan.map((b) => <BarisBerkas key={b.id} id={b.id} nama={b.filename} keterangan="Salinan aman · sudah diperiksa petugas" bisaBuka={b.canOpen} />)}
              </ul><p style={kecil}>Salinan menutup NIK dan nomor HP. Berkas asli hanya untuk pemilik dan petugas.</p></section>
          </>} />
      </main>
    </>
  );
}
