import { withUser } from "@/lib/access";
import { retrySeal } from "@/lib/history";

type Ctx = { params: Promise<{ receipt: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => Response.json({ checkpoint: await retrySeal(user, receipt) }));
}
