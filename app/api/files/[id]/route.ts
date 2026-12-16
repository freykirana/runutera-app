import { withUser } from "@/lib/access";
import { readFile } from "@/lib/files";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  return withUser(req, async (user) => {
    const f = await readFile(user, id);
    return new Response(f.bytes, { headers: {
      "Content-Type": f.mimeType, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
      "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    } });
  });
}
