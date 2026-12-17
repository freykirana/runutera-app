// Unggah satu berkas ke POST /api/files (sebelum pengajuan atau perbaikan). Pesan dari papan WargaBaru.
import { jenisBerkas, ukuran } from "./format";
import { kodeServer, toast } from "./Toast";

export type Unggahan = { nama: string; jenis?: string; ukuran?: string } & ({ id: string; galat?: undefined } | { id?: undefined; galat: string });

const MAKS = 4 * 1024 * 1024;
const JENIS = ["application/pdf", "image/jpeg", "image/png"];
const PESAN: Record<string, string> = {
  berkas_terlalu_besar: "Berkas lebih dari 4 MB. Kecilkan atau foto ulang, lalu pilih lagi.",
  jenis_berkas_tidak_didukung: "Jenis berkas tidak didukung. Gunakan PDF, JPG, atau PNG.",
};
// Tanpa kode: pemeriksaan di peramban agar berkas besar tidak terkirim (server tetap memeriksa ulang); undefined = boleh dikirim
export function pesanUnggah(file: File, kode?: string) {
  if (kode) return PESAN[kode] ?? `Berkas gagal diunggah (${kode}). Coba lagi.`;
  if (file.size > MAKS) return PESAN.berkas_terlalu_besar;
  if (!JENIS.includes(file.type)) return PESAN.jenis_berkas_tidak_didukung;
}
const gagal = (nama: string, kode: string): Unggahan => ({ nama, galat: PESAN[kode] ?? `Berkas gagal diunggah (${kode}). Coba lagi.` });

// Toast selama dan setelah unggah (papan Toast: "Sedang mengunggah berkas…"); pesan di baris berkas tetap tampil
export const toastUnggah = {
  mulai: (nama: string) => toast({ jenis: "memuat", judul: "Sedang mengunggah berkas…", isi: "Jangan tutup halaman ini.", kode: nama }),
  galat: (pesan: string, kode?: string, id?: number) => toast({ jenis: "galat", judul: "Berkas belum terunggah.", isi: pesan, kode: kodeServer(kode, !!kode && (kode in PESAN || kode === "salinan_sama_dengan_asli")) }, id),
};

export async function unggah(file: File): Promise<Unggahan> {
  const pra = pesanUnggah(file);
  if (pra) return toastUnggah.galat(pra), { nama: file.name, galat: pra };
  const body = new FormData();
  body.append("file", file);
  const id = toastUnggah.mulai(file.name);
  const res = await fetch("/api/files", { method: "POST", body }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok) {
    const g = gagal(file.name, data?.error ?? (res ? String(res.status) : "jaringan"));
    toastUnggah.galat(g.galat!, data?.error, id);
    return g;
  }
  toast({ jenis: "sukses", judul: "Berkas terunggah.", isi: "Berkas ikut terkirim saat formulir dikirim." }, id);
  return { nama: file.name, id: data.id, jenis: jenisBerkas(data.mimeType), ukuran: ukuran(data.size) };
}

// Membuka pemilih berkas tanpa elemen tampak (papan memakai tautan "Tambah berkas")
export function pilihBerkas(onPilih: (f: File) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
  input.onchange = () => input.files?.[0] && onPilih(input.files[0]);
  input.click();
}
