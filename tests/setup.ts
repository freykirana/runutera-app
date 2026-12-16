// Diimpor pertama oleh setiap tes dan oleh global-setup. .env.test dimuat lewat --env-file; dotenv tidak menimpanya.
import "dotenv/config";

process.env.AI_PROVIDER = "none"; // tes tidak pernah memakai LLM, walau kunci API ada di .env atau lingkungan

for (const k of ["DATABASE_URL", "MIGRATE_URL", "CHECKPOINT_URL", "CHECKPOINT_MIGRATE_URL"]) {
  const u = new URL(process.env[k] ?? "missing://");
  if (!["localhost", "127.0.0.1"].includes(u.hostname) || !u.pathname.endsWith("_test"))
    throw new Error(`Tes diblokir: ${k} harus database lokal berakhiran _test.`);
}
