import type { ReactNode } from "react";

// Lencana status: latar 15 persen, garis 1 px warna status, teks navy, tanpa titik
const TONES = {
  sukses: "23,132,63",
  info: "51,112,213",
  peringatan: "160,103,7",
  galat: "210,60,60",
  aksen: "107,92,246",
  netral: "107,114,128",
} as const;

export type PillTone = keyof typeof TONES;

export default function Pill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  const rgb = TONES[tone];
  return (
    <span style={{
      display: "inline-flex", fontWeight: 600, fontSize: 13, borderRadius: 999, padding: "2px 11px",
      background: `rgba(${rgb},.15)`, border: `1px solid rgb(${rgb})`, boxSizing: "border-box", color: "#142B49", whiteSpace: "nowrap",
    }}>
      {children}
    </span>
  );
}
