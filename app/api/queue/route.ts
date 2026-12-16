import { listQueue, withUser } from "@/lib/access";
import { simNow } from "@/lib/clock";
import { deadlineView } from "@/lib/deadlines";
import { ensureOverdue } from "@/lib/history";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  return withUser(req, async (user) => {
    const cases = await listQueue(user);
    const now = await simNow(prisma);
    return Response.json(await Promise.all(cases.map(async ({ id, ...c }) => {
      await ensureOverdue(id);
      return { ...c, deadline: await deadlineView(id, now) };
    })));
  });
}
