import type { Prisma } from "../generated/prisma/client";
import { HttpError, requireRole, type SessionUser } from "./access";
import { prisma } from "./prisma";

// Jam simulasi: hanya untuk peristiwa dan tenggat. Sesi, masa izin, dan batas waktu AI memakai jam asli.
export async function simNow(db: Prisma.TransactionClient): Promise<Date> {
  const clock = await db.simClock.findUnique({ where: { id: 1 } });
  return new Date(Date.now() + Number(clock?.offsetMs ?? 0));
}

// Demo: majukan jam simulasi (petugas). Tidak boleh mundur agar urutan waktu peristiwa tetap benar.
export async function setSimNow(user: SessionUser, body: unknown) {
  requireRole(user, "petugas");
  const target = new Date(String((body as { now?: unknown } | null)?.now ?? ""));
  if (isNaN(target.getTime())) throw new HttpError(400, "data_tidak_valid");
  const offsetMs = BigInt(target.getTime() - Date.now());
  await prisma.simClock.createMany({ data: [{ id: 1 }], skipDuplicates: true });
  const { count } = await prisma.simClock.updateMany({ where: { id: 1, offsetMs: { lte: offsetMs } }, data: { offsetMs } });
  if (!count) throw new HttpError(409, "jam_tidak_boleh_mundur");
  return { now: await simNow(prisma) };
}
