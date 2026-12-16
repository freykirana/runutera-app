import { grantCompanion, HttpError, listGrants, withUser } from "@/lib/access";

type Ctx = { params: Promise<{ receipt: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => Response.json(await listGrants(user, receipt)));
}

export async function POST(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => {
    const body = await req.json().catch(() => {
      throw new HttpError(400, "data_tidak_valid");
    });
    const g = await grantCompanion(user, receipt, body?.email, body?.expiresAt);
    return Response.json({ grantId: g.id, expiresAt: g.expiresAt }, { status: 201 });
  });
}
