import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { newReceipt, parseReceipt } from "../lib/receipt";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as caseRoute from "../app/api/cases/[receipt]/route";
import * as grantsRoute from "../app/api/cases/[receipt]/grants/route";
import * as grantRoute from "../app/api/cases/[receipt]/grants/[grantId]/route";

// Hak akses diuji lewat Request HTTP mentah ke Route Handler, dengan cookie sesi asli dari route Better Auth.
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const UNIT = `UNIT_A_${RUN}`;
const U: Record<string, { id: string; email: string; cookie: string }> = {};
let receipt = "";

const http = (path: string, cookie = "", init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, "content-type": "application/json", cookie } });
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });
const getCase = (r: string, who?: string) =>
  caseRoute.GET(http(`/api/cases/${r}`, who ? U[who].cookie : ""), ctx({ receipt: r }));
const postGrant = (who: string, email: string, expiresAt: string) =>
  grantsRoute.POST(http(`/api/cases/${receipt}/grants`, U[who].cookie, { method: "POST", body: JSON.stringify({ email, expiresAt }) }), ctx({ receipt }));
const delGrant = (who: string, grantId: string) =>
  grantRoute.DELETE(http(`/api/cases/${receipt}/grants/${grantId}`, U[who].cookie, { method: "DELETE" }), ctx({ receipt, grantId }));
const inOneHour = () => new Date(Date.now() + 3600_000).toISOString();

async function signIn(email: string) {
  const res = await authRoute.POST(http("/api/auth/sign-in/email", "", { method: "POST", body: JSON.stringify({ email, password: PASS }) }));
  assert.equal(res.status, 200, `masuk sebagai ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

before(async () => {
  const people = { owner: "warga", other: "warga", companion: "pendamping", staff: "petugas", staffOther: "petugas" };
  for (const [key, role] of Object.entries(people)) {
    const email = `${key}-${RUN}@uji.test`;
    const { user } = await auth.api.createUser({ body: { email, name: key, password: PASS, role: role as "user" } });
    U[key] = { id: user.id, email, cookie: await signIn(email) };
  }
  await prisma.staffUnit.create({ data: { userId: U.staff.id, unitCode: UNIT } });
  await prisma.staffUnit.create({ data: { userId: U.staffOther.id, unitCode: `UNIT_B_${RUN}` } });
  const sop = await prisma.sopVersion.create({
    data: { serviceCode: "UJI", regionCode: "0000", version: RUN, url: "https://contoh.test", unitCode: UNIT, requirements: [] },
  });
  // data kasus uji langsung di database tes (fungsi pengajuan baru ada di tahap 3)
  receipt = newReceipt();
  await prisma.case.create({
    data: { receipt, ownerId: U.owner.id, submissionKey: randomUUID(), contentHash: "uji", regionCode: "0000",
      serviceCode: "UJI", sopVersionId: sop.id, unitCode: UNIT, stage: "PEMERIKSAAN", createdAt: new Date() },
  });
});

after(async () => {
  const ids = Object.values(U).map((u) => u.id);
  await prisma.caseGrant.deleteMany({ where: { case: { receipt } } });
  await prisma.case.deleteMany({ where: { receipt } });
  await prisma.sopVersion.deleteMany({ where: { version: RUN } });
  await prisma.staffUnit.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

test("resi: bolak-balik, toleran huruf kecil/tanpa strip, salah ketik ditolak", () => {
  for (let i = 0; i < 1000; i++) {
    const r = newReceipt();
    assert.equal(parseReceipt(r), r);
    assert.equal(parseReceipt(r.toLowerCase().replace(/-/g, "")), r);
  }
  const r = newReceipt();
  const typo = r.slice(0, 3) + (r[3] === "A" ? "B" : "A") + r.slice(4);
  assert.equal(parseReceipt(typo), null);
});

test("tanpa sesi ditolak 401", async () => {
  assert.equal((await getCase(receipt)).status, 401);
});

test("pemilik bisa membuka, juga dengan resi huruf kecil", async () => {
  assert.equal((await getCase(receipt, "owner")).status, 200);
  assert.equal((await getCase(receipt.toLowerCase(), "owner")).status, 200);
});

test("pengguna lain dijawab sama dengan resi yang tidak ada", async () => {
  const denied = await getCase(receipt, "other");
  const missing = await getCase(newReceipt(), "other");
  assert.equal(denied.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(await denied.json(), await missing.json());
});

test("petugas hanya melihat kasus di unitnya", async () => {
  assert.equal((await getCase(receipt, "staff")).status, 200);
  assert.equal((await getCase(receipt, "staffOther")).status, 404);
});

test("pendamping: tanpa izin ditolak, berizin diterima, dicabut ditolak", async () => {
  assert.equal((await getCase(receipt, "companion")).status, 404);
  const created = await postGrant("owner", U.companion.email, inOneHour());
  assert.equal(created.status, 201);
  const { grantId } = await created.json();
  assert.equal((await getCase(receipt, "companion")).status, 200);

  assert.equal((await postGrant("companion", U.other.email, inOneHour())).status, 403); // bukan pemilik
  assert.equal((await delGrant("other", grantId)).status, 404); // tidak punya hak atas kasus
  assert.equal((await getCase(receipt, "companion")).status, 200);

  assert.equal((await delGrant("owner", grantId)).status, 204);
  assert.equal((await getCase(receipt, "companion")).status, 404);
});

test("pendamping dengan izin kedaluwarsa ditolak", async () => {
  const c = await prisma.case.findUniqueOrThrow({ where: { receipt } });
  const g = await prisma.caseGrant.create({
    data: { caseId: c.id, userId: U.companion.id, expiresAt: new Date(Date.now() - 1000), createdAt: new Date() },
  });
  assert.equal((await getCase(receipt, "companion")).status, 404);
  await prisma.caseGrant.delete({ where: { id: g.id } });
});

test("izin hanya untuk akun pendamping dan masa depan", async () => {
  assert.equal((await postGrant("owner", U.other.email, inOneHour())).status, 422);
  assert.equal((await postGrant("owner", "tidak-ada@uji.test", inOneHour())).status, 422);
  assert.equal((await postGrant("owner", U.companion.email, "2020-01-01T00:00:00Z")).status, 400);
});

test("warga tidak bisa mengubah perannya, membuat akun, atau mendaftar", async () => {
  await authRoute.POST(http("/api/auth/update-user", U.owner.cookie, { method: "POST", body: JSON.stringify({ role: "petugas" }) }));
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: U.owner.id } })).role, "warga");

  const email = `penyusup-${RUN}@uji.test`;
  const created = await authRoute.POST(http("/api/auth/admin/create-user", U.owner.cookie, {
    method: "POST", body: JSON.stringify({ email, password: PASS, name: "x", role: "petugas" }) }));
  assert.ok(created.status >= 400, `create-user: ${created.status}`);
  const signUp = await authRoute.POST(http("/api/auth/sign-up/email", "", {
    method: "POST", body: JSON.stringify({ email, password: PASS, name: "x" }) }));
  assert.ok(signUp.status >= 400, `sign-up: ${signUp.status}`);
  assert.equal(await prisma.user.count({ where: { email } }), 0);
});

test("setelah keluar, cookie lama tidak berlaku", async () => {
  const cookie = await signIn(U.other.email);
  assert.equal((await caseRoute.GET(http(`/api/cases/${receipt}`, cookie), ctx({ receipt }))).status, 404);
  const out = await authRoute.POST(http("/api/auth/sign-out", cookie, { method: "POST", body: "{}" }));
  assert.equal(out.status, 200);
  assert.equal((await caseRoute.GET(http(`/api/cases/${receipt}`, cookie), ctx({ receipt }))).status, 401);
});
