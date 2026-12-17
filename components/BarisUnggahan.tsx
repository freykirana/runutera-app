import type { CSSProperties, ReactNode } from "react";
import { TOMBOL } from "./kasus";
import type { Unggahan } from "./unggah";

// Tombol berpenampilan tautan (papan memakai <a> untuk "Hapus", "Pilih ulang", "Tambah berkas")
export const TAUTAN: CSSProperties = { fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", background: "none", border: 0, padding: 0, color: "#397DB8", textDecoration: "underline", ...TOMBOL };

// Satu berkas yang baru diunggah: berhasil ("PDF, 1,2 MB · sudah terunggah") atau galat (garis merah).
// pemisah: papan warga memakai ", " antara jenis dan ukuran, papan pendamping " · ".
export default function BarisUnggahan({ u, pemisah = ", ", aksi }: { u: Unggahan; pemisah?: string; aksi: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", border: `1px solid ${u.galat ? "#F0B4B4" : "#E5F1F8"}`, borderRadius: 12, padding: "12px 16px" }}>
      <div style={{ minWidth: 0 }}><div style={{ fontWeight: 600, color: "#142B49", wordBreak: "break-all" }}>{u.nama}</div>
        {u.galat ? <div role="alert" style={{ fontSize: 14, color: "#B4232C" }}>{u.galat}</div> : <div style={{ fontSize: 14, color: "#6B7280" }}>{u.jenis}{pemisah}{u.ukuran} · sudah terunggah</div>}</div>
      {aksi}
    </div>
  );
}
