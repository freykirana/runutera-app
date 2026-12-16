import { getDuplicatePair, HttpError, type SessionUser } from "./access";
import { prisma } from "./prisma";

// Hanya penanda untuk petugas: kedua kasus, resi, tahap, dan hak pemohon tidak berubah. Boleh dikoreksi.
export async function decideDuplicate(user: SessionUser, id: string, body: unknown) {
  const decision = (body as { decision?: unknown } | null)?.decision;
  const pair = await getDuplicatePair(user, id);
  if (decision !== "berkaitan" && decision !== "berbeda") throw new HttpError(400, "data_tidak_valid");
  return prisma.duplicatePair.update({
    where: { id: pair.id }, data: { decision, decidedById: user.id, decidedAt: new Date() },
    select: { id: true, reason: true, decision: true, decidedAt: true },
  });
}
