// Sekali per `npm test`, sebelum semua file tes: migrasi lalu kosongkan runutera_test dan checkpoint_test.
// Memakai kredensial pemilik HANYA setelah pengaman di setup.ts lolos. Hak peran app dan cp tidak disentuh.
import "./setup.ts";
import { execSync } from "node:child_process";
import { Client } from "pg";

async function run(url, sql) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

export async function globalSetup() {
  execSync("npx prisma migrate deploy", { stdio: "ignore" });
  await run(process.env.MIGRATE_URL, `DO $$ DECLARE t text; BEGIN
    SELECT string_agg(format('%I', tablename), ', ') INTO t FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations';
    IF t IS NOT NULL THEN EXECUTE 'TRUNCATE ' || t || ' RESTART IDENTITY CASCADE'; END IF;
  END $$;`);
  await run(process.env.CHECKPOINT_MIGRATE_URL, "TRUNCATE checkpoint");
}
