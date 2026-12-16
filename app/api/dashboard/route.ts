import { HttpError } from "@/lib/access";
import { dashboard } from "@/lib/dashboard";

// Publik, hanya agregat (aturan privasi di lib/dashboard.ts)
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    return Response.json(await dashboard(q.get("month"), q.get("region") || null, q.get("service") || null));
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.code }, { status: e.status });
    throw e;
  }
}
