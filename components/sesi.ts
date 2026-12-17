// Sesi untuk halaman (server). Hanya membaca: pemeriksaan hak tetap di API.
import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/access";
import { auth } from "@/lib/auth";
import { simNow } from "@/lib/clock";
import { jamSingkat } from "./format";
import { prisma } from "@/lib/prisma";

export type Role = "warga" | "pendamping" | "petugas";
export type Viewer = { role: Role; jam: string; now: string; unit: string; nama: string; email: string };

export const HOME: Record<Role, string> = { warga: "/saya", pendamping: "/pendamping", petugas: "/petugas" };
// shortcut: nama unit ditulis di sini karena backend hanya menyimpan kodenya; pindahkan ke database bila unit bertambah
const UNIT_NAMES: Record<string, string> = { DINSOS_SMG: "Dinsos Kota Semarang", DUKCAPIL_SMG: "Dukcapil Kota Semarang" };

const isRole = (r: string): r is Role => r in HOME;

export async function getViewer(): Promise<Viewer | null> {
  // Nama dan email untuk menu akun: langsung dari sesi Better Auth
  const s = await auth.api.getSession({ headers: await headers() });
  const user = s && { id: s.user.id, role: s.user.role ?? "" };
  if (!user || !isRole(user.role)) return null;
  const [now, staff] = await Promise.all([
    simNow(prisma),
    user.role === "petugas" ? prisma.staffUnit.findUnique({ where: { userId: user.id } }) : null,
  ]);
  return { role: user.role, jam: jamSingkat(now), now: now.toISOString(), unit: staff ? UNIT_NAMES[staff.unitCode] ?? staff.unitCode : "", nama: s.user.name, email: s.user.email };
}

// Untuk halaman yang wajib masuk: proxy.ts hanya melihat ada tidaknya cookie, ini memeriksa sesinya.
export async function requirePage(path: string, roles: Role[]) {
  const h = await headers();
  const user = await getUser(h);
  if (!user) redirect(`/masuk?ke=${encodeURIComponent(path)}${getSessionCookie(h) ? "&alasan=sesi" : ""}`);
  if (!isRole(user.role) || !roles.includes(user.role)) redirect("/akses-ditolak?kode=403");
  return user;
}
