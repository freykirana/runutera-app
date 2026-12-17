"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

const MENU = [
  { id: "beranda", label: "Beranda" },
  { id: "mengapa", label: "Mengapa Runutera?" },
  { id: "cara-kerja", label: "Cara Kerja" },
  { id: "transparansi", label: "Transparansi" },
];

// Bagian dengan tinggi terlihat terbesar di antara batas atas (bawah header) dan batas bawah layar.
export function dominan(kotak: { id: string; top: number; bottom: number }[], atas: number, bawah: number) {
  let pilih = kotak[0]?.id, terbesar = 0;
  for (const k of kotak) {
    const t = Math.min(k.bottom, bawah) - Math.max(k.top, atas);
    if (t > terbesar) { terbesar = t; pilih = k.id; }
  }
  return pilih;
}

// Menu anchor header Beranda: garis bawah mengikuti bagian yang paling dominan di layar
export default function MenuAnchor({ gaya, gayaAktif }: { gaya: CSSProperties; gayaAktif: CSSProperties }) {
  const [aktif, setAktif] = useState("beranda");
  const kunci = useRef(false); // selama gulir halus dari klik, pengamat tidak mengubah menu aktif
  const navRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const bagian = MENU.map((m) => document.getElementById(m.id)).filter((e): e is HTMLElement => !!e);
    if (!bagian.length) return;
    const tinggiHeader = navRef.current?.closest("header")?.offsetHeight ?? 0;

    const hitung = () => {
      if (kunci.current) return;
      const el = document.scrollingElement ?? document.documentElement;
      // Di dasar halaman bagian terakhir bisa terlalu pendek untuk dominan; anggap dia yang dituju.
      if (el.scrollTop + window.innerHeight >= el.scrollHeight - 2) return setAktif(bagian[bagian.length - 1].id);
      const kotak = bagian.map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, top: r.top, bottom: r.bottom }; });
      if (kotak[0].top > tinggiHeader) return setAktif(MENU[0].id); // di atas bagian pertama
      setAktif(dominan(kotak, tinggiHeader, window.innerHeight) ?? MENU[0].id);
    };

    const ambang = Array.from({ length: 21 }, (_, i) => i / 20);
    const io = new IntersectionObserver(hitung, { rootMargin: `-${tinggiHeader}px 0px 0px 0px`, threshold: ambang });
    bagian.forEach((b) => io.observe(b));

    // Klik menu: kunci sampai guliran berhenti 150ms (juga bila tidak ada guliran sama sekali)
    let jeda: ReturnType<typeof setTimeout> | undefined;
    const lepas = () => { clearTimeout(jeda); jeda = setTimeout(() => { kunci.current = false; hitung(); }, 150); };
    const gulir = () => { if (kunci.current) lepas(); };
    const klik = (e: Event) => {
      const id = (e.currentTarget as HTMLAnchorElement).hash.slice(1);
      kunci.current = true;
      setAktif(id);
      lepas();
    };
    const tautan = Array.from(document.querySelectorAll<HTMLAnchorElement>(MENU.map((m) => `a[href="#${m.id}"]`).join(",")));
    tautan.forEach((a) => a.addEventListener("click", klik));
    window.addEventListener("scroll", gulir, { passive: true });
    return () => {
      io.disconnect();
      clearTimeout(jeda);
      tautan.forEach((a) => a.removeEventListener("click", klik));
      window.removeEventListener("scroll", gulir);
    };
  }, []);

  return (
    <>
      <span ref={navRef} hidden />
      {MENU.map((m) => {
        const on = m.id === aktif;
        return (
          <a key={m.id} href={`#${m.id}`} aria-current={on ? "location" : undefined}
            style={on ? gayaAktif : gaya}>
            {m.label}
          </a>
        );
      })}
    </>
  );
}
