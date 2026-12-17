"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";

// Notifikasi (toast), papan Toast.dc.html. Satu penampung di root layout untuk semua peran; dipanggil dengan
// toast({...}) dari komponen mana pun, termasuk fungsi biasa seperti unggah(). Melengkapi, bukan menggantikan,
// pesan di halaman: papan sukses pengajuan dan galat di bawah isian tetap dipakai.
export type JenisToast = "sukses" | "galat" | "memuat" | "info";
export type IsiToast = { jenis: JenisToast; judul: string; isi?: string; kode?: string };
type Toast = IsiToast & { id: number; versi: number; keluar?: boolean };

const WARNA: Record<JenisToast, [string, string]> = {
  sukses: ["#17843F", "rgba(23,132,63,.14)"],
  galat: ["#D23C3C", "rgba(210,60,60,.14)"],
  memuat: ["#397DB8", "rgba(57,125,184,.14)"],
  info: ["#3370D5", "rgba(51,112,213,.14)"],
};
const LAMA: Record<JenisToast, number> = { sukses: 5000, info: 5000, galat: 10000, memuat: 0 };
const MAKS = 3;

let daftar: Toast[] = [];
let nomor = 0;
const pendengar = new Set<() => void>();
const ubah = (baru: Toast[]) => { daftar = baru; pendengar.forEach((f) => f()); };

// Kode di toast hanya untuk galat tak terduga: kode server yang belum punya kalimat sendiri (adaKalimat false), atau
// galat 5xx dari kontrak API. Bukan "jaringan" atau angka status. Huruf besar: kode Better Auth.
const KODE_5XX = new Set(["checkpoint_tidak_tersedia", "penyimpanan_penuh"]); // 503 dan 507 di docs/kontrak-api.md
export const kodeServer = (k?: string, adaKalimat = false) =>
  k && k !== "jaringan" && /^[A-Za-z_]+$/.test(k) && (!adaKalimat || KODE_5XX.has(k)) ? k : undefined;

// Tampilkan toast. Dengan id toast yang masih tampil (misalnya "memuat"), isinya diganti di tempat.
export function toast(t: IsiToast, id?: number): number {
  const ada = id !== undefined && daftar.find((x) => x.id === id && !x.keluar);
  if (ada) {
    ubah(daftar.map((x) => (x === ada ? { ...t, id: x.id, versi: x.versi + 1 } : x)));
    return ada.id;
  }
  // Pesan yang sama tidak ditampilkan dua kali
  const kembar = daftar.find((x) => !x.keluar && x.jenis === t.jenis && x.judul === t.judul && x.isi === t.isi && x.kode === t.kode);
  if (kembar) return kembar.id;
  const baru = { ...t, id: ++nomor, versi: 0 };
  const tampil = [...daftar.filter((x) => !x.keluar), baru];
  ubah(tampil.slice(-MAKS)); // terbaru di bawah; yang lebih lama hilang bila lebih dari 3
  return baru.id;
}

// Menutup toast memuat hanya menyembunyikannya; prosesnya tetap berjalan dan hasilnya muncul sebagai toast baru
export function tutupToast(id: number) {
  if (!daftar.some((x) => x.id === id && !x.keluar)) return;
  ubah(daftar.map((x) => (x.id === id ? { ...x, keluar: true } : x)));
  setTimeout(() => ubah(daftar.filter((x) => x.id !== id)), 120);
}

const Ikon = ({ jenis }: { jenis: JenisToast }) => {
  const warna = WARNA[jenis][0];
  if (jenis === "memuat") return <svg className="toast-putar" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={warna} strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="#E5F1F8" /><path d="M12 3a9 9 0 0 1 9 9" /></svg>;
  const garis = { sukses: "M8 12.5l2.8 2.8L16 9.5", galat: "M12 7.5v5.5M12 16.5h.01", info: "M12 11v5.5M12 7.5h.01" }[jenis];
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={warna} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d={garis} /></svg>;
};

export function KartuToast({ t }: { t: Toast }) {
  const sisa = useRef(LAMA[t.jenis]);
  const mulai = useRef(0);
  const pewaktu = useRef<ReturnType<typeof setTimeout>>(undefined);
  const jalan = () => {
    if (!sisa.current) return; // memuat: tetap sampai prosesnya selesai
    mulai.current = Date.now();
    pewaktu.current = setTimeout(() => tutupToast(t.id), sisa.current);
  };
  const tahan = () => { clearTimeout(pewaktu.current); if (sisa.current) sisa.current = Math.max(1, sisa.current - (Date.now() - mulai.current)); };

  // Isi diganti (memuat -> sukses/galat): hitung mundur dimulai lagi sesuai jenis barunya
  useEffect(() => {
    sisa.current = LAMA[t.jenis];
    jalan();
    return () => clearTimeout(pewaktu.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.versi, t.jenis]);

  const [warna, latar] = WARNA[t.jenis];
  return (
    <div role={t.jenis === "galat" ? "alert" : "status"} className="toast" data-keluar={t.keluar || undefined} onMouseEnter={tahan} onMouseLeave={jalan}
      style={{ pointerEvents: "auto", width: 360, boxSizing: "border-box", background: "#fff", border: "1px solid #E5F1F8", borderRadius: 12, boxShadow: `0 8px 24px rgba(20,43,73,.18),inset 4px 0 0 ${warna}`, padding: "14px 12px 14px 20px", display: "flex", gap: 12, alignItems: "flex-start" }}>
      <span style={{ flex: "none", width: 32, height: 32, borderRadius: "50%", background: latar, display: "flex", alignItems: "center", justifyContent: "center" }}><Ikon jenis={t.jenis} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 15, lineHeight: 1.35, color: "#142B49" }}>{t.judul}</div>
        {t.isi && <div style={{ marginTop: 2, fontSize: 14, lineHeight: 1.45, color: "#263445" }}>{t.isi}</div>}
        {t.kode && <div className="mono" style={{ marginTop: 6, fontSize: 13, color: "#6B7280", overflowWrap: "anywhere" }}>{t.kode}</div>}
      </div>
      <button type="button" aria-label="Tutup notifikasi" onClick={() => tutupToast(t.id)} style={{ flex: "none", width: 28, height: 28, border: 0, background: "transparent", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}

const KOSONG: Toast[] = [];
const langganan = (f: () => void) => { pendengar.add(f); return () => { pendengar.delete(f); }; };

export default function Toaster() {
  const semua = useSyncExternalStore(langganan, () => daftar, () => KOSONG);

  // Esc menutup toast terbaru. Didengar di window, jadi menu akun dan panel jam (yang mendengar di document dan
  // memanggil preventDefault) menutup dirinya lebih dulu tanpa ikut menutup toast.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const terbaru = daftar.findLast((x) => !x.keluar);
      if (terbaru) tutupToast(terbaru.id);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  // Di bawah header yang menempel (z-index 30, termasuk dropdown menu akun di dalamnya): kanan bawah, 24px dari tepi
  return (
    <div style={{ position: "fixed", right: 24, bottom: 24, zIndex: 20, display: "flex", flexDirection: "column", gap: 12, pointerEvents: "none" }}>
      {semua.map((t) => <KartuToast key={t.id} t={t} />)}
    </div>
  );
}
