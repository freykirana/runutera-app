import { randomInt } from "node:crypto";
const A = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const mod37 = (s: string) => [...s].reduce((r, c) => (r * 32 + A.indexOf(c)) % 37, 0);
const fmt = (s: string) => `RN-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;

export function newReceipt(): string {
  for (;;) {
    let b = "";
    for (let i = 0; i < 10; i++) b += A[randomInt(32)];
    const c = mod37(b);
    if (c < 32) return fmt(b + A[c]);
  }
}

export function parseReceipt(input: string): string | null {
  let s = input.toUpperCase().replace(/[\s-]/g, "");
  if (s.length === 13 && s.startsWith("RN")) s = s.slice(2);
  s = s.replace(/[IL]/g, "1").replace(/O/g, "0");
  if (!/^[0-9A-HJKMNP-TV-Z]{11}$/.test(s) || A[mod37(s.slice(0, 10))] !== s[10]) return null;
  return fmt(s);
}
