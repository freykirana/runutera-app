"use client";

import { useState, type FormEvent } from "react";
import Button from "@/components/Button";
import Card from "@/components/Card";
import Field from "@/components/Field";
import Notice from "@/components/Notice";
import { kodeServer, toast } from "@/components/Toast";

type Galat = { judul: string; isi: string; kode?: string; adaKalimat?: boolean };

// Formulir papan KataSandi. Isi kolom hanya dikirim di badan POST, tidak pernah ke URL, log, atau toast.
export default function FormKataSandi({ min, maks }: { min: number; maks: number }) {
  const [galat, setGalat] = useState<Galat | null>(null);
  const [proses, setProses] = useState(false);

  const gagal = (g: Galat) => {
    setGalat(g);
    toast({ jenis: "galat", judul: "Kata sandi belum diganti.", isi: `${g.judul} ${g.isi}`, kode: kodeServer(g.kode, g.adaKalimat) });
  };

  async function simpan(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (proses) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const [lama, baru, ulang] = ["lama", "baru", "ulang"].map((k) => String(fd.get(k) ?? ""));
    if (baru !== ulang) return gagal({ judul: "Kata sandi baru tidak sama.", isi: "Ketik ulang di kolom “Ulangi kata sandi baru”." });
    if (baru === lama) return gagal({ judul: "Kata sandi baru sama dengan yang sekarang.", isi: "Pilih kata sandi lain." });
    setProses(true);
    setGalat(null);
    const keluarkan = fd.get("keluarkan") === "on";
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: lama, newPassword: baru, revokeOtherSessions: keluarkan }),
      }).catch(() => null);
      if (res?.ok) {
        form.reset();
        toast({ jenis: "sukses", judul: "Kata sandi diganti.", isi: keluarkan ? "Perangkat lain sudah dikeluarkan." : undefined });
        return;
      }
      const data = await res?.json().catch(() => null);
      // Kode hanya ditampilkan bila datang dari server (Better Auth memakai huruf besar)
      const kode = typeof data?.code === "string" && /^[A-Z_]+$/.test(data.code) ? data.code : undefined;
      if (kode === "INVALID_PASSWORD") return gagal({ judul: "Kata sandi sekarang salah.", isi: "Periksa lagi, lalu coba sekali lagi.", kode, adaKalimat: true });
      if (kode === "PASSWORD_TOO_SHORT") return gagal({ judul: "Kata sandi baru terlalu pendek.", isi: `Gunakan minimal ${min} karakter.`, kode, adaKalimat: true });
      if (kode === "PASSWORD_TOO_LONG") return gagal({ judul: "Kata sandi baru terlalu panjang.", isi: `Gunakan paling banyak ${maks} karakter.`, kode, adaKalimat: true });
      if (res?.status === 401) return gagal({ judul: "Sesi Anda berakhir.", isi: "Masuk lagi untuk melanjutkan.", kode, adaKalimat: true });
      gagal({ judul: "Kata sandi belum diganti.", isi: res ? "Coba lagi sebentar lagi." : "Tidak dapat menghubungi server. Coba lagi.", kode });
    } finally {
      setProses(false);
    }
  }

  return (
    <Card style={{ padding: 32 }}>
      <form onSubmit={simpan} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <Field id="cp" name="lama" label="Kata sandi sekarang" type="password" autoComplete="current-password" required />
        <Field id="np" name="baru" label="Kata sandi baru" type="password" autoComplete="new-password" required />
        <Field id="rp" name="ulang" label="Ulangi kata sandi baru" type="password" autoComplete="new-password" required />
        {galat && <Notice tone="galat"><b>{galat.judul}</b> {galat.isi}{galat.kode && ` (${galat.kode})`}</Notice>}
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15, color: "#142B49" }}>
          <input type="checkbox" name="keluarkan" defaultChecked style={{ marginTop: 3, width: 18, height: 18 }} />
          <span><b>Keluarkan perangkat lain</b><br /><span style={{ fontSize: 14, color: "#6B7280" }}>Anda tetap masuk di peramban ini.</span></span>
        </label>
        <div><Button type="submit" disabled={proses} aria-busy={proses} style={{ padding: "0 24px", whiteSpace: "nowrap" }}>Simpan kata sandi</Button></div>
      </form>
    </Card>
  );
}
