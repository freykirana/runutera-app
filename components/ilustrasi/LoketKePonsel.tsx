// Ilustrasi dari papan desain, disalin utuh lewat pengubah HTML->JSX. Jangan diubah dengan tangan.
export default function LoketKePonsel() {
  return (
    <svg viewBox="0 0 540 380" aria-hidden="true" fill="none" style={{ width: "100%", height: "auto", display: "block" }}>
      <rect x="12" y="12" width="516" height="356" rx="28" fill="#E5F1F8" />
      <g>
        <rect x="44" y="70" width="216" height="200" rx="14" fill="#FFFFFF" stroke="#142B49" strokeWidth="3" />
        <path d="M44 84a14 14 0 0 1 14-14h188a14 14 0 0 1 14 14v22H44z" fill="#142B49" />
        <text x="152" y="95" textAnchor="middle" fill="#FFFFFF" fontSize="13" fontWeight="700" letterSpacing="1" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          LOKET DINSOS
        </text>
        <rect x="66" y="124" width="172" height="84" rx="8" fill="#F8FAFC" stroke="#8EBCE6" strokeWidth="1.5" />
        <line x1="152" y1="124" x2="152" y2="208" stroke="#8EBCE6" strokeWidth="1.5" />
        <rect x="30" y="250" width="244" height="26" rx="8" fill="#142B49" />
        <path d="M82 250v-30l10-10h42l10 10v30z" fill="#8EBCE6" stroke="#397DB8" strokeWidth="1.5" />
        <line x1="94" y1="228" x2="144" y2="228" stroke="#397DB8" strokeWidth="2" strokeLinecap="round" />
        <line x1="94" y1="237" x2="126" y2="237" stroke="#397DB8" strokeWidth="2" strokeLinecap="round" />
        <g transform="translate(176 206) rotate(5)">
          <rect width="62" height="44" rx="6" fill="#FFFFFF" stroke="#397DB8" strokeWidth="1.5" />
          <text x="8" y="17" fill="#142B49" fontSize="8.5" fontWeight="600" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>
            RN-SMG4-
          </text>
          <text x="8" y="28" fill="#142B49" fontSize="8.5" fontWeight="600" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>
            8K2P-9Q7
          </text>
          <line x1="8" y1="35" x2="42" y2="35" stroke="#8EBCE6" strokeWidth="2" strokeLinecap="round" />
        </g>
      </g>
      <path d="M286 180Q312 160 338 172" stroke="#397DB8" strokeWidth="1.5" strokeDasharray="3 5" strokeLinecap="round" opacity=".8" />
      <path d="M334.3 167.3L338 172L332 172.4" stroke="#397DB8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity=".8" />
      <g>
        <rect x="352" y="34" width="150" height="312" rx="26" fill="#142B49" />
        <rect x="362" y="52" width="130" height="276" rx="16" fill="#FFFFFF" />
        <rect x="404" y="40" width="46" height="6" rx="3" fill="#397DB8" />
        <text x="377" y="82" fill="#6B7280" fontSize="9.5" fontWeight="600" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          Tanda terima berkas
        </text>
        <text x="377" y="102" fill="#142B49" fontSize="9.5" fontWeight="600" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>
          RN-SMG4-8K2P-9Q7
        </text>
        <rect x="377" y="114" width="100" height="22" rx="11" fill="#3370D5" fillOpacity=".15" stroke="#3370D5" />
        <text x="427" y="129" textAnchor="middle" fill="#142B49" fontSize="10" fontWeight="600" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          Pemeriksaan
        </text>
        <line x1="388" y1="168" x2="388" y2="268" stroke="#8EBCE6" strokeWidth="2" />
        <line x1="388" y1="168" x2="388" y2="218" stroke="#397DB8" strokeWidth="2" />
        <circle cx="388" cy="168" r="8" fill="#17843F" />
        <path d="M384.5 168.2l2.5 2.5 4.5-5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="388" cy="218" r="8" fill="#142B49" stroke="#397DB8" strokeWidth="2" />
        <circle cx="388" cy="218" r="2.5" fill="#E5F1F8" />
        <circle cx="388" cy="268" r="7" fill="#FFFFFF" stroke="#8EBCE6" strokeWidth="2" />
        <text x="404" y="172" fill="#142B49" fontSize="10.5" fontWeight="600" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          Diajukan
        </text>
        <text x="404" y="222" fill="#142B49" fontSize="10.5" fontWeight="700" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          Pemeriksaan
        </text>
        <text x="404" y="272" fill="#6B7280" fontSize="10.5" fontWeight="500" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          Hasil
        </text>
        <rect x="377" y="296" width="100" height="22" rx="8" fill="#E5F1F8" />
        <text x="427" y="311" textAnchor="middle" fill="#142B49" fontSize="9.5" fontWeight="600" style={{ fontFamily: "var(--font-public-sans), sans-serif" }}>
          Riwayat utuh
        </text>
      </g>
    </svg>
  );
}
