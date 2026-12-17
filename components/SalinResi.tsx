"use client";
import { useState, type ReactNode } from "react";
import { PIL2, TOMBOL } from "./kasus";

// Tombol "Salin nomor resi" (papan WargaResi dan WargaBaruBerhasil)
export default function SalinResi({ resi, ikon }: { resi: string; ikon?: ReactNode }) {
  const [tersalin, setTersalin] = useState(false);
  return (
    <button type="button" style={{ ...PIL2, ...TOMBOL }} onClick={() => navigator.clipboard.writeText(resi).then(() => setTersalin(true))}>
      {ikon}{tersalin ? "Nomor resi tersalin" : "Salin nomor resi"}
    </button>
  );
}
