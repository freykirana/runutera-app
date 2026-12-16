import { withUser } from "@/lib/access";
import { readUpload, uploadForCase } from "@/lib/files";

type Ctx = { params: Promise<{ receipt: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => Response.json(await uploadForCase(user, receipt, await readUpload(req)), { status: 201 }));
}
