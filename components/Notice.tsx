import type { ReactNode } from "react";

// Kotak pesan dari papan desain (Masuk, Panduan, Dasbor). Warna peringatan #F59E0B memang dipakai papan.
const TONES = {
  info: { background: "#E5F1F8", border: "1px solid #8EBCE6" },
  peringatan: { background: "rgba(245,158,11,.15)", border: "1px solid #F59E0B" },
  galat: { background: "rgba(210,60,60,.12)", border: "1px solid #D23C3C" },
};

export default function Notice({ tone, large, children, style }: {
  tone: keyof typeof TONES; large?: boolean; children: ReactNode; style?: React.CSSProperties;
}) {
  return (
    <div role={tone === "galat" ? "alert" : undefined} style={{
      display: "flex", gap: large ? 12 : 10, alignItems: "flex-start", borderRadius: 12, color: "#142B49",
      padding: large ? "14px 18px" : "10px 14px", fontSize: large ? 15 : 14, ...TONES[tone], ...style,
    }}>
      {tone === "galat" ? (
        <svg style={{ flex: "none", marginTop: 2 }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#B4232C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" /></svg>
      ) : (
        <svg style={{ flex: "none", marginTop: 2 }} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#397DB8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
      )}
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}
