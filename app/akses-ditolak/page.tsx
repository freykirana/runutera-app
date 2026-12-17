import { ButtonLink } from "@/components/Button";
import Footer from "@/components/Footer";
import { HeaderSesi } from "@/components/Header";
import KeluarButton from "@/components/KeluarButton";
import { getViewer, HOME } from "@/components/sesi";

// /akses-ditolak?kode=401|403|404 (papan AksesDitolak)
const CASES = {
  "401": { title: "Masuk dulu untuk membuka halaman ini", text: "Halaman ini hanya untuk akun yang sudah masuk. Setelah masuk, Anda kembali ke halaman tadi." },
  "403": { title: "Halaman ini bukan untuk akun Anda", text: "Peran akun Anda tidak punya izin untuk membukanya. Kasus hanya bisa dibuka oleh pemiliknya, pendamping berizin, atau petugas unitnya." },
  "404": { title: "Halaman atau resi tidak ditemukan", text: "Periksa nomor resinya. Resi milik orang lain atau yang izinnya sudah dicabut juga tampil seperti ini, tanpa memberi tahu mana yang benar." },
};

// Membaca sesi atau parameter URL saat diminta, jadi tidak bisa dirender lebih dulu
export const instant = false;
export const metadata = { title: "Akses ditolak" };

export default async function AksesDitolak({ searchParams }: PageProps<"/akses-ditolak">) {
  const { kode, ke } = await searchParams;
  const code = kode === "401" || kode === "403" ? kode : "404";
  const c = CASES[code];
  const viewer = await getViewer();
  const home = viewer ? HOME[viewer.role] : HOME.warga; // belum masuk: /saya mengalihkan ke /masuk
  const back = typeof ke === "string" && ke.startsWith("/") && !ke.startsWith("//") ? `?ke=${encodeURIComponent(ke)}` : "";

  return (
    <>
      <HeaderSesi active="" />
      <main>
        <section>
          <div style={{ maxWidth: 1280, margin: "0 auto", padding: "56px 40px", boxSizing: "border-box" }}>
            <div className="card" style={{ padding: 32, maxWidth: 560 }}>
              <h1 style={{ margin: 0, fontWeight: 600, fontSize: 24, color: "#142B49" }}>{c.title}</h1>
              <p style={{ margin: "10px 0 0", fontSize: 16 }}>{c.text}</p>
              <div style={{ marginTop: 22, display: "flex", gap: 12, flexWrap: "wrap" }}>
                {code === "401" ? <ButtonLink href={`/masuk${back}`}>Masuk</ButtonLink> : <ButtonLink href={home}>Ke halaman saya</ButtonLink>}
                {code === "403" && viewer && <KeluarButton className="btn btn2" />}
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
