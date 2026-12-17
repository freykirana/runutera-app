"use client";

import { useRouter } from "next/navigation";
import { useState, type CSSProperties, type ReactNode } from "react";

// Keluar lewat Better Auth (POST /api/auth/sign-out), lalu ke halaman masuk
export default function KeluarButton({ className, style, ikon }: { className?: string; style?: CSSProperties; ikon?: ReactNode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className={className} style={style} disabled={busy} onClick={async () => {
      setBusy(true);
      await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => {});
      router.replace("/masuk");
      router.refresh();
    }}>
      {ikon}Keluar
    </button>
  );
}
