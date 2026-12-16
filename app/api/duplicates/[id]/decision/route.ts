import { withUser } from "@/lib/access";
import { decideDuplicate } from "@/lib/duplicates";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  return withUser(req, async (user) => Response.json(await decideDuplicate(user, id, await req.json().catch(() => null))));
}
