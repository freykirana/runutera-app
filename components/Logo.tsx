// Lambang putih + "Runutera" untuk latar navy (README desain bagian 1). Ukuran lambang: 28 header, 32 Beranda, 36 Masuk.
export default function Logo({ size = 28 }: { size?: number }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M13 8V40" stroke="#fff" strokeWidth="6" />
        <path d="M13 11H27A9 9 0 0 1 27 29H13" stroke="#fff" strokeWidth="6" />
        <path d="M22 29h8l4 4h-8zM29 36h8l4 4h-8z" fill="#8EBCE6" />
      </svg>
      <span style={{ fontFamily: "var(--font-archivo),system-ui,sans-serif", fontWeight: 800, fontSize: 22, letterSpacing: "-0.02em", color: "#fff" }}>
        Runutera
      </span>
    </span>
  );
}
