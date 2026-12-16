import { withUser } from "@/lib/access";
import { reviewCopy } from "@/lib/files";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  return withUser(req, async (user) => Response.json(await reviewCopy(user, id, await req.json().catch(() => null))));
}
