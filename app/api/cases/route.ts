import { listMyCases, withUser } from "@/lib/access";
import { submitCase } from "@/lib/cases";
import { simNow } from "@/lib/clock";
import { deadlineView } from "@/lib/deadlines";
import { prisma } from "@/lib/prisma";

// Warga: kasus miliknya. Pendamping: kasus berizin aktif. Murni baca: tanpa ensureOverdue, jadi keterlambatan
// baru tercatat saat kasusnya dibuka atau masuk antrean; status tenggat tetap dihitung dari jam simulasi.
export async function GET(req: Request) {
  return withUser(req, async (user) => {
    const cases = await listMyCases(user);
    const now = await simNow(prisma);
    return Response.json(await Promise.all(cases.map(async ({ id, ...c }) => {
      const { label, status } = await deadlineView(id, now);
      return { ...c, deadline: { label, status } };
    })));
  });
}

export async function POST(req: Request) {
  return withUser(req, async (user) => {
    const { receipt, created } = await submitCase(user, await req.json().catch(() => null));
    return Response.json({ receipt }, { status: created ? 201 : 200 });
  });
}
