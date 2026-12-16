import { revokeGrant, withUser } from "@/lib/access";

type Ctx = { params: Promise<{ receipt: string; grantId: string }> };

export async function DELETE(req: Request, { params }: Ctx) {
  const { receipt, grantId } = await params;
  return withUser(req, async (user) => {
    await revokeGrant(user, receipt, grantId);
    return new Response(null, { status: 204 });
  });
}
