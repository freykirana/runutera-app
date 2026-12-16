// Sakelar modul AI. Pakai: npm run ai            (lihat status)
//                         npm run ai -- A02 on   (nyalakan)  |  npm run ai -- all off
import { prisma } from "../lib/prisma";

const MODULES = ["A01", "A02", "A03", "A04"];

async function main() {
  const [mod, state] = process.argv.slice(2).map((s) => s.toUpperCase());
  if (mod) {
    if (!(mod === "ALL" || MODULES.includes(mod)) || !["ON", "OFF"].includes(state))
      throw new Error("Pakai: npm run ai -- <A01|A02|A03|A04|all> <on|off>");
    await prisma.aiModule.updateMany({
      where: mod === "ALL" ? {} : { module: mod },
      data: { enabled: state === "ON" },
    });
  }
  for (const m of await prisma.aiModule.findMany({ orderBy: { module: "asc" } }))
    console.log(`${m.module}: ${m.enabled ? "aktif" : "mati"}`);
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
