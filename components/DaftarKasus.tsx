import Link from "next/link";
import type { ReactNode } from "react";
import { GET as daftarKasus } from "@/app/api/cases/route";
import Pill from "./Pill";
import { bacaApi } from "./api";
import { tanggal } from "./format";
import { LENCANA_TENGGAT, namaLayanan, TAHAP, type StatusTenggat } from "./kasus";

// Daftar kasus warga dan pendamping (papan Warga dan Pendamping): GET /api/cases
export type BarisKasus = { receipt: string; serviceCode: string; stage: string; createdAt: string; deadline: { label: string; status: StatusTenggat } };

export const bacaDaftarKasus = async () => (await bacaApi<BarisKasus[]>(daftarKasus, "/api/cases")).data;

export function JudulHalaman({ judul, keterangan }: { judul: string; keterangan: string }) {
  return <div><h1 style={{ margin: 0, fontWeight: 600, fontSize: 28, lineHeight: 1.2, color: "#142B49", letterSpacing: "-0.01em" }}>{judul}</h1><p style={{ margin: "4px 0 0", fontSize: 15, color: "#6B7280" }}>{keterangan}</p></div>;
}

// basis: awalan tautan resi ("/saya" atau "/pendamping")
export function TabelKasus({ kasus, basis }: { kasus: BarisKasus[]; basis: string }) {
  return (
    <div style={{ marginTop: 28 }}><div className="card" style={{ overflow: "hidden" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead><tr><th scope="col">Nomor resi</th><th scope="col">Layanan</th><th scope="col">Tahap</th><th scope="col">Target waktu</th><th scope="col">Diajukan</th><th scope="col"><span style={{ position: "absolute", left: -9999 }}>Buka</span></th></tr></thead>
      <tbody>
        {kasus.map((k) => {
          const href = `${basis}/${k.receipt}`;
          const [tone, teks] = LENCANA_TENGGAT[k.deadline.status];
          return (
            <tr key={k.receipt}>
              <td className="mono" style={{ fontWeight: 600 }}><Link href={href} style={{ color: "#142B49", textDecoration: "none" }}>{k.receipt}</Link></td>
              <td>{namaLayanan(k.serviceCode)}</td>
              <td>{k.stage === "PERLU_PERBAIKAN" ? <span style={{ fontWeight: 600, color: "#142B49" }}>{TAHAP[k.stage]}</span> : TAHAP[k.stage] ?? k.stage}</td>
              <td><div style={{ fontSize: 14, color: "#263445" }}>{k.deadline.label}</div><div style={{ marginTop: 4 }}><Pill tone={tone}>{teks}</Pill></div></td>
              <td style={{ color: "#6B7280" }}>{tanggal(k.createdAt)}</td>
              <td style={{ textAlign: "right" }}><Link href={href} style={{ fontWeight: 600, textDecoration: "none" }}>Buka</Link></td>
            </tr>
          );
        })}
      </tbody>
    </table></div></div>
  );
}

// Kotak informasi biru dengan ikon i
export function KotakInfo({ children, style }: { children: ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: "#E5F1F8", border: "1px solid #8EBCE6", borderRadius: 12, padding: "14px 18px", fontSize: 15, color: "#142B49", ...style }}>
      <svg style={{ flex: "none", marginTop: 2 }} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#397DB8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
      <span>{children}</span>
    </div>
  );
}

// Kartu kosong (papan WargaKosong dan PendampingKosong)
export function KartuKosong({ judul, teks, maxWidth, children }: { judul: string; teks: string; maxWidth: string; children?: ReactNode }) {
  return (
    <div className="card" style={{ marginTop: 28, padding: "56px 32px", textAlign: "center" }}>
      <div style={{ fontWeight: 600, fontSize: 24, color: "#142B49" }}>{judul}</div>
      <p style={{ margin: "10px auto 0", maxWidth, color: "#6B7280" }}>{teks}</p>
      {children}
    </div>
  );
}
