import { findSop } from "@/lib/cases";

// Publik, tanpa AI: jalur, daftar berkas, dan tautan SOP
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const service = q.get("service");
  const region = q.get("region");
  const sop = service && region ? await findSop(service, region) : null;
  if (!sop) return Response.json({ manual: true });
  return Response.json({ sopVersion: sop.version, url: sop.url, unitCode: sop.unitCode, requirements: sop.requirements });
}
