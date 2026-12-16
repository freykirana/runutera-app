import { withUser } from "@/lib/access";
import { verifyForUser } from "@/lib/history";

type Ctx = { params: Promise<{ receipt: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => Response.json(await verifyForUser(user, receipt)));
}
