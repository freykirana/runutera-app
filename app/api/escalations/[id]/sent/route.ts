import { withUser } from "@/lib/access";
import { markSent } from "@/lib/escalation";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  return withUser(req, async (user) => Response.json(await markSent(user, id, await req.json().catch(() => null))));
}
