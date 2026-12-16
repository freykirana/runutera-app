import { withUser } from "@/lib/access";
import { readJob } from "@/lib/ai-runner";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  return withUser(req, async (user) => Response.json(await readJob(user, id)));
}
