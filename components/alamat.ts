// Alamat tujuan setelah masuk (?ke=): hanya jalur di situs ini, selain itu undefined (jatuh ke halaman bawaan peran).
// "//contoh.com" dan "/\contoh.com" membawa ke situs lain; peramban membuang tab dan baris baru dari URL,
// jadi "/<tab>/contoh.com" menjadi "//contoh.com". Skema seperti "https:" juga ditolak di mana pun letaknya.
export function safePath(p?: string) {
  if (!p || !p.startsWith("/") || p.startsWith("//") || p.startsWith("/\\")) return undefined;
  if (/[\u0000-\u001F\u007F\s\\]/.test(p) || /[a-z][a-z0-9+.-]*:/i.test(p)) return undefined;
  return new URL(p, "http://situs.invalid").origin === "http://situs.invalid" ? p : undefined; // cadangan
}
