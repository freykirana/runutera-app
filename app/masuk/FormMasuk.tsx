"use client";

import { useState, type FormEvent } from "react";
import Notice from "@/components/Notice";

const HOME: Record<string, string> = { warga: "/saya", pendamping: "/pendamping", petugas: "/petugas" };
// Hanya jalur di situs ini: "//contoh.com" atau "/\contoh.com" bisa membawa ke situs lain
const safePath = (p?: string) => (p && p.startsWith("/") && !p.startsWith("//") && !p.startsWith("/\\") ? p : undefined);

const label = { fontSize: 14, fontWeight: 500, color: "#142B49" } as const;
const input = { width: "100%", height: 46, boxSizing: "border-box", borderRadius: 12, border: "1px solid #8EBCE6", background: "#fff", fontFamily: "inherit", fontSize: 15, color: "#142B49" } as const;

// Formulir dari papan Masuk; keadaan dialihkan, sesi berakhir, dan galat dari papan MasukKondisi
export default function FormMasuk({ next, notice }: { next?: string; notice?: "dialihkan" | "sesi" }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/sign-in/email", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: fd.get("email"), password: fd.get("password") }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.message ?? data?.error ?? `Gagal masuk (${res.status}).`);
        return;
      }
      let role: string | undefined = data?.user?.role;
      if (!role) role = (await (await fetch("/api/auth/get-session")).json())?.user?.role;
      window.location.assign(safePath(next) ?? HOME[role ?? ""] ?? "/"); // muat ulang penuh agar header membaca sesi baru
    } catch {
      setError("Tidak dapat menghubungi server. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ background: "#fff", border: "1px solid #8EBCE6", borderRadius: 16, padding: 32, boxShadow: "0 2px 10px rgba(20,43,73,.05)", display: "flex", flexDirection: "column", gap: 20, boxSizing: "border-box" }}>
      {notice === "dialihkan" && <Notice tone="info">Masuk dulu untuk membuka halaman tadi. Setelah masuk, Anda kembali ke sana.</Notice>}
      {notice === "sesi" && <Notice tone="peringatan">Sesi Anda berakhir. Masuk lagi untuk melanjutkan.</Notice>}
      {error && <Notice tone="galat">{error}</Notice>}
      <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={label}>Email</span>
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <span style={{ position: "absolute", left: 14, display: "flex" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect width="20" height="16" x="2" y="4" rx="2" />
              <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
            </svg>
          </span>
          <input name="email" type="email" placeholder="nama@contoh.id" autoComplete="username" required style={{ ...input, padding: "0 16px 0 40px" }} />
        </div>
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <label htmlFor="pw" style={label}>Kata sandi</label>
        </div>
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <input id="pw" name="password" type={show ? "text" : "password"} placeholder="Masukkan kata sandi" autoComplete="current-password" required style={{ ...input, padding: "0 112px 0 16px" }} />
          <button type="button" aria-pressed={show} onClick={() => setShow(!show)}
            style={{ position: "absolute", right: 8, height: 32, padding: "0 12px", border: 0, borderRadius: 8, background: "transparent", fontFamily: "inherit", fontSize: 13, fontWeight: 500, color: "#142B49", cursor: "pointer" }}>
            {show ? "Sembunyikan" : "Tampilkan"}
          </button>
        </div>
      </div>
      <button type="submit" disabled={busy} aria-busy={busy}
        style={{ marginTop: 4, display: "flex", alignItems: "center", justifyContent: "center", height: 48, borderRadius: 999, background: "#142B49", color: "#fff", fontWeight: 600, fontSize: 15, border: 0, fontFamily: "inherit", cursor: "pointer" }}>
        Masuk
      </button>
    </form>
  );
}
