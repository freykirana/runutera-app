import { getCase, listDuplicatePairs, withUser } from "@/lib/access";
import { readJobs } from "@/lib/ai-runner";
import { simNow } from "@/lib/clock";
import { deadlineView } from "@/lib/deadlines";
import { listFiles } from "@/lib/files";
import { ensureOverdue } from "@/lib/history";
import { maskText } from "@/lib/mask";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ receipt: string }> };

// Status verifikasi = hasil tersimpan terakhir; verifikasi sungguhan lewat POST .../verify.
export async function GET(req: Request, { params }: Ctx) {
  const { receipt } = await params;
  return withUser(req, async (user) => {
    const c = await getCase(user, receipt);
    await ensureOverdue(c.id);
    // Saran AI hanya untuk petugas. Statusnya dibaca sebelum berkas, draf, dan pasangan: yang "selesai" pasti ikut terbaca di bawah.
    let aiJobs;
    if (user.role === "petugas") {
      const subjects = await Promise.all([
        prisma.fileAttachment.findMany({ where: { caseId: c.id }, select: { id: true } }),
        prisma.escalationDraft.findMany({ where: { deadline: { caseId: c.id } }, select: { id: true } }),
      ]);
      aiJobs = await readJobs({ subjectId: { in: [c.id, ...subjects.flat().map((x) => x.id)] } });
    }
    const [stage, events, v, deadline, files, detail, escalations, duplicates] = await Promise.all([
      prisma.case.findUniqueOrThrow({ where: { id: c.id }, select: { stage: true } }).then((x) => x.stage),
      prisma.caseEvent.findMany({
        where: { caseId: c.id }, orderBy: { seq: "asc" },
        select: { seq: true, occurredAt: true, actorRole: true, stage: true, reasonCode: true, destinationCode: true, evidenceSha256: true },
      }),
      prisma.verificationResult.findUnique({ where: { caseId: c.id } }),
      deadlineView(c.id, await simNow(prisma)),
      listFiles(user, c),
      prisma.caseDetail.findUnique({ where: { caseId: c.id }, select: { note: true, formData: true } }),
      user.role === "petugas" ? prisma.escalationDraft.findMany({
        where: { deadline: { caseId: c.id } }, orderBy: { createdAt: "asc" },
        select: { id: true, status: true, content: true, createdAt: true, approvedAt: true },
      }) : undefined,
      user.role === "petugas" ? listDuplicatePairs(user, c.id) : undefined,
    ]);
    const covered = v?.status === "utuh" ? v.checkedSeq : 0;
    return Response.json({
      receipt: c.receipt, stage, createdAt: c.createdAt,
      outcome: await outcomeOf(c.id, stage, events),
      deadline,
      // memuat NIK dan nomor HP: pendamping tidak menerimanya sama sekali
      formData: user.role === "petugas" || c.ownerId === user.id ? detail?.formData : undefined,
      // catatan pemohon juga bisa memuat data pribadi: pendamping tidak menerimanya (kuncinya tidak ada)
      note: user.role === "petugas" || c.ownerId === user.id ? (detail?.note ? maskText(detail.note) : null) : undefined,
      files,
      escalations,
      aiJobs,
      duplicates,
      events: events.map((e) => ({
        seq: e.seq, occurredAt: e.occurredAt, actorRole: e.actorRole, stage: e.stage,
        reasonCode: e.reasonCode, destinationCode: e.destinationCode, verified: e.seq <= covered,
      })),
      verification: v
        ? { status: v.status, reason: v.reason, verifiedAt: v.verifiedAt, coveredSeq: v.checkedSeq }
        : { status: "belum_diverifikasi", reason: null, verifiedAt: null, coveredSeq: 0 },
    });
  });
}

// "AKTIF" hanya jika bukti hasil yang dipakai saat masuk HASIL_TERKONFIRMASI dicatat petugas mengonfirmasi aktif
async function outcomeOf(caseId: string, stage: string, events: { stage: string; evidenceSha256: string | null }[]) {
  if (stage !== "HASIL_TERKONFIRMASI") return null;
  const entered = events.findLast((e, i) => e.stage === stage && events[i - 1]?.stage !== stage);
  if (!entered?.evidenceSha256) return null;
  const ev = await prisma.evidence.findFirst({ where: { caseId, sha256: entered.evidenceSha256, kind: "hasil", confirmsActive: true } });
  return ev ? "AKTIF" : null;
}
