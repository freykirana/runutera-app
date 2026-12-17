import { GET as panduan } from "@/app/api/panduan/route";
import { HeaderSesi } from "@/components/Header";
import { bacaApi } from "@/components/api";
import { requirePage } from "@/components/sesi";
import FormAjukan from "./FormAjukan";

// Satu-satunya layanan dan wilayah yang punya SOP di backend (seed); belum ada API daftar layanan
const LAYANAN = { kode: "REAKTIVASI_PBI_JKN", nama: "Reaktivasi PBI JKN" };
const WILAYAH = { kode: "3374", nama: "Kota Semarang" };

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Ajukan permohonan" };

// Papan WargaBaru dan WargaBaruBerhasil
export default async function Ajukan() {
  await requirePage("/ajukan", ["warga"]);
  const { data } = await bacaApi<{ requirements?: string[] }>(panduan, `/api/panduan?service=${LAYANAN.kode}&region=${WILAYAH.kode}`);
  return (
    <>
      <HeaderSesi active="/ajukan" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        <FormAjukan layanan={LAYANAN} wilayah={WILAYAH} syarat={data.requirements ?? []} />
      </main>
    </>
  );
}
