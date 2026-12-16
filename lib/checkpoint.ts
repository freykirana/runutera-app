// Database checkpoint (terpisah, lewat pg). Peran cp hanya bisa INSERT dan SELECT.
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { Pool } from "pg";

// shortcut: kunci publik diturunkan dari kunci privat dan keyId ikut ditandatangani; checkpoint ber-keyId
// lain dianggap tidak sah. Tambah daftar kunci publik lama di kode saat kunci dirotasi.
let keys: { priv: KeyObject; pub: KeyObject; keyId: string } | undefined;
function signingKeys() {
  if (!keys) {
    const priv = createPrivateKey({ key: Buffer.from(process.env.CHECKPOINT_PRIVATE_KEY!, "base64"), format: "der", type: "pkcs8" });
    const pub = createPublicKey(priv);
    const keyId = createHash("sha256").update(pub.export({ type: "spki", format: "der" })).digest("hex").slice(0, 16);
    keys = { priv, pub, keyId };
  }
  return keys;
}

// Satu pool per URL, dibaca saat dipakai
const pools = new Map<string, Pool>();
function db() {
  const url = process.env.CHECKPOINT_URL!;
  let pool = pools.get(url);
  if (!pool) {
    pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000, allowExitOnIdle: true });
    pool.on("error", (e) => console.error("checkpoint pool:", e.message));
    pools.set(url, pool);
  }
  return pool;
}

const bodyOf = (keyId: string, caseId: string, seq: number, hash: string) =>
  JSON.stringify(["runutera.checkpoint.v1", keyId, caseId, seq, hash]);

export async function insertCheckpoint(caseId: string, seq: number, hash: string) {
  const { priv, keyId } = signingKeys();
  const body = bodyOf(keyId, caseId, seq, hash);
  const signature = sign(null, Buffer.from(body), priv).toString("base64");
  await db().query(
    "INSERT INTO checkpoint (case_id, seq, body, signature) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
    [caseId, seq, body, signature],
  );
}

export type Checkpoint = { seq: number; hash: string | null; valid: boolean };

// Tanda tangan, keyId, dan kecocokan isi dengan baris diperiksa di sini
export async function readCheckpoints(caseId: string): Promise<Checkpoint[]> {
  const { pub, keyId } = signingKeys();
  const { rows } = await db().query<{ seq: number; body: string; signature: string }>(
    "SELECT seq, body, signature FROM checkpoint WHERE case_id = $1 ORDER BY seq", [caseId]);
  return rows.map((r) => {
    let hash: string | null = null;
    try {
      const [, k, c, s, h] = JSON.parse(r.body);
      if (k === keyId && c === caseId && s === r.seq && typeof h === "string") hash = h;
    } catch {}
    const signed = verify(null, Buffer.from(r.body), pub, Buffer.from(r.signature, "base64"));
    return { seq: r.seq, hash, valid: signed && hash !== null };
  });
}

export async function checkpointCaseIds(): Promise<string[]> {
  const { rows } = await db().query<{ case_id: string }>("SELECT DISTINCT case_id FROM checkpoint");
  return rows.map((r) => r.case_id);
}
