import { withUser } from "@/lib/access";
import { escalationPdf } from "@/lib/escalation";

type Ctx = { params: Promise<{ receipt: string }> };

// Dibuat saat diminta, tidak disimpan
export async function GET(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => {
    const f = await escalationPdf(user, receipt, new URL(req.url).searchParams.get("escalationId") ?? undefined);
    return new Response(new Uint8Array(f.pdf), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="tindak-lanjut-${f.receipt}.pdf"`,
      "Cache-Control": "private, no-store",
    } });
  });
}
