// Verifikasi semua kasus terhadap database checkpoint. Pakai: npm run verify
import { verifyAll } from "../lib/history";
import { prisma } from "../lib/prisma";

verifyAll()
  .then(({ missingCases, broken }) => {
    for (const id of missingCases) console.log(`HILANG dari database utama: ${id}`);
    for (const b of broken) console.log(`RUSAK ${b.caseId}: ${b.reason}`);
    if (!missingCases.length && !broken.length) console.log("Semua riwayat utuh.");
    else process.exitCode = 1;
  })
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
