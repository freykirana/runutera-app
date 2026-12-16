import { withUser } from "@/lib/access";
import { setSimNow, simNow } from "@/lib/clock";
import { prisma } from "@/lib/prisma";

// Semua yang sudah masuk boleh membaca; memajukan tetap hanya petugas
export async function GET(req: Request) {
  return withUser(req, async () => Response.json({ now: await simNow(prisma) }));
}

export async function PUT(req: Request) {
  return withUser(req, async (user) => Response.json(await setSimNow(user, await req.json().catch(() => null))));
}
