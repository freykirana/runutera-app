import { withUser } from "@/lib/access";
import { transitionCase } from "@/lib/history";

type Ctx = { params: Promise<{ receipt: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => Response.json(await transitionCase(user, receipt, await req.json().catch(() => null)), { status: 201 }));
}
