import Link from "next/link";
import { GET as bacaAntrean } from "@/app/api/queue/route";
import { KartuKosong } from "@/components/DaftarKasus";
import { HeaderSesi } from "@/components/Header";
import Pill from "@/components/Pill";
import { bacaApi } from "@/components/api";
import { jamMenit, jamSingkat } from "@/components/format";
import { LENCANA_TENGGAT, TAHAP, type Kasus } from "@/components/kasus";
import { getViewer, requirePage } from "@/components/sesi";
import CariAntrean from "./CariAntrean";

// Membaca sesi saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Antrean petugas" };

type BarisAntrean = Pick<Kasus, "receipt" | "stage" | "createdAt" | "deadline">;

// Kolom "Sisa atau lewat" (README desain bagian 5): menit dari backend, kasus tanpa tenggat terbuka kosong
function Sisa({ d }: { d: Kasus["deadline"] }) {
  const sel = { whiteSpace: "nowrap" } as const;
  if (d.status === "lewat") return <td style={{ ...sel, color: "#B4232C", fontWeight: 600 }}>Lewat {jamMenit(d.overdueMinutes ?? 0)}</td>;
  const teks = d.status === "berjalan" ? `Sisa ${jamMenit(d.remainingMinutes ?? 0)}` : d.status === "dijeda" ? `Dijeda · sisa ${jamMenit(d.remainingMinutes ?? 0)}` : "—";
  return <td style={{ ...sel, color: "#263445", fontWeight: 400 }}>{teks}</td>;
}

// Papan Petugas (antrean); hasil pencarian PetugasCari ada di CariAntrean
export default async function Antrean() {
  await requirePage("/petugas", ["petugas"]);
  const [viewer, { data: antrean }] = await Promise.all([getViewer(), bacaApi<BarisAntrean[]>(bacaAntrean, "/api/queue")]);

  return (
    <>
      <HeaderSesi active="/petugas" />
      <main style={{ maxWidth: 1248, margin: "0 auto", padding: "36px 28px 72px", boxSizing: "border-box", width: "100%" }}>
        <CariAntrean unit={viewer?.unit ?? ""}>
          {antrean.length === 0
            ? <KartuKosong judul="Antrean kosong" teks="Belum ada kasus di unit Anda." maxWidth="30em" />
            : <>
              <div style={{ marginTop: 24 }}><div className="card" style={{ overflow: "hidden" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th scope="col">Nomor resi</th><th scope="col">Tahap</th><th scope="col">Target waktu</th><th scope="col">Sisa atau lewat</th><th scope="col">Diajukan</th><th scope="col"><span style={{ position: "absolute", left: -9999 }}>Buka</span></th></tr></thead>
                <tbody>
                  {antrean.map((k) => {
                    const href = `/petugas/kasus/${k.receipt}`;
                    const [tone, teks] = LENCANA_TENGGAT[k.deadline.status];
                    return (
                      <tr key={k.receipt}>
                        <td className="mono" style={{ fontWeight: 600 }}><Link href={href} style={{ color: "#142B49", textDecoration: "none" }}>{k.receipt}</Link></td>
                        {/* Papan: tahap ditebalkan bila petugas perlu menyatakan berkas lengkap */}
                        <td>{k.deadline.status === "menunggu_konfirmasi" ? <span style={{ fontWeight: 600, color: "#142B49" }}>{TAHAP[k.stage]}</span> : TAHAP[k.stage] ?? k.stage}</td>
                        <td><div style={{ fontSize: 14, color: "#263445" }}>{k.deadline.label}</div><div style={{ marginTop: 4 }}><Pill tone={tone}>{teks}</Pill></div></td>
                        <Sisa d={k.deadline} />
                        <td style={{ color: "#6B7280", whiteSpace: "nowrap" }}>{jamSingkat(k.createdAt)}</td>
                        <td style={{ textAlign: "right" }}><Link href={href} style={{ fontWeight: 600, textDecoration: "none" }}>Buka</Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div></div>
              <p style={{ margin: "14px 0 0", fontSize: 14, color: "#6B7280" }}>Waktu dihitung pada jam kantor Senin–Jumat (sekarang 07.00–15.00 WIB) menurut jam simulasi. Kasus tanpa tenggat terbuka (menunggu konfirmasi atau informasi) hanya punya label dan status, jadi kolom sisa kosong.</p>
            </>}
        </CariAntrean>
      </main>
    </>
  );
}
