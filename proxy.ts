import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

// Pemeriksaan cepat: tanpa cookie sesi langsung ke /masuk. Sesi yang sah dan perannya tetap diperiksa
// di halaman (requirePage di components/sesi.ts) dan di setiap API.
export function proxy(req: NextRequest) {
  if (getSessionCookie(req)) return NextResponse.next();
  const url = new URL("/masuk", req.url);
  url.searchParams.set("ke", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

// Halaman yang wajib masuk (menu peran di components/Header.tsx)
export const config = {
  matcher: ["/saya/:path*", "/ajukan/:path*", "/pendamping/:path*", "/petugas/:path*", "/kata-sandi"],
};
