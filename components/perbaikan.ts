import { kodeServer, toast } from "./Toast";

// Toast setelah POST /api/cases/{receipt}/resubmit (warga dan pendamping). Kalimat galat dan info dari papan Toast.
export function toastPerbaikan(kode?: string, pesan?: string) {
  if (!kode) return toast({ jenis: "sukses", judul: "Perbaikan terkirim.", isi: "Kasus kembali ke Pemeriksaan. Petugas akan memeriksa berkasnya lagi." });
  if (kode === "tidak_ada_perubahan") return toast({ jenis: "info", judul: "Belum ada yang diubah.", isi: "Ubah catatan atau berkas dulu sebelum mengirim." });
  const isi = kode === "transisi_tidak_sah" ? "Kasus tidak sedang menunggu perbaikan. Muat ulang halaman, lalu coba lagi." : pesan ?? "Coba lagi sebentar lagi.";
  return toast({ jenis: "galat", judul: "Perbaikan belum terkirim.", isi, kode: kodeServer(kode, kode === "transisi_tidak_sah" || !!pesan) });
}
