import { withUser } from "@/lib/access";
import { approveDraft } from "@/lib/escalation";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  return withUser(req, async (user) => Response.json(await approveDraft(user, id, await req.json().catch(() => null))));
}
