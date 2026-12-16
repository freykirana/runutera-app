import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { admin } from "better-auth/plugins";
import { prisma } from "../lib/prisma";
import { ADMIN_PATHS, auth } from "../lib/auth";
import { getUser } from "../lib/access";
import * as authRoute from "../app/api/auth/[...all]/route";

// Jalur HTTP plugin admin ditutup lewat disabledPaths; seed dan tes tetap memakai auth.api langsung di server.
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const U: Record<string, { id: string; email: string; cookie: string }> = {};

const http = (path: string, cookie = "", init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, "content-type": "application/json", cookie } });

async function signIn(email: string) {
  const res = await authRoute.POST(http("/api/auth/sign-in/email", "", { method: "POST", body: JSON.stringify({ email, password: PASS }) }));
  assert.equal(res.status, 200, `masuk sebagai ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

before(async () => {
  // "admin" adalah peran yang dikenali plugin: penutupan harus berlaku bahkan untuknya
  for (const [key, role] of Object.entries({ warga: "warga", admin: "admin" })) {
    const email = `admin-uji-${key}-${RUN}@uji.test`;
    const { user } = await auth.api.createUser({ body: { email, name: key, password: PASS, role: role as "user" } });
    U[key] = { id: user.id, email, cookie: await signIn(email) };
  }
});

after(async () => {
  await prisma.user.deleteMany({ where: { email: { contains: `-${RUN}@uji.test` } } });
  await prisma.$disconnect();
});

test("daftar path yang ditutup sama persis dengan semua endpoint plugin admin terpasang", () => {
  const plugin = Object.values(admin().endpoints).map((e) => e.path).sort();
  assert.deepEqual([...ADMIN_PATHS].sort(), plugin);
  assert.equal(ADMIN_PATHS.length, 15);
});

test("setiap /api/auth/admin/<nama> menjawab 404 lewat HTTP, juga untuk akun berperan admin", async () => {
  const methods = new Map<string, string>(Object.values(admin().endpoints).map((e) => [e.path, e.options.method as string]));
  for (const path of ADMIN_PATHS) {
    const method = methods.get(path)!;
    for (const who of ["warga", "admin", ""]) {
      const cookie = who ? U[who].cookie : "";
      const res = method === "GET"
        ? await authRoute.GET(http(`/api/auth${path}?id=${U.warga.id}`, cookie))
        : await authRoute.POST(http(`/api/auth${path}`, cookie, { method: "POST", body: JSON.stringify({ userId: U.warga.id }) }));
      assert.equal(res.status, 404, `${method} ${path} sebagai ${who || "anonim"}: ${res.status}`);
    }
  }
});

test("create-user, set-role, dan impersonate-user dengan akun admin tidak berefek", async () => {
  const email = `admin-uji-baru-${RUN}@uji.test`;
  const post = (path: string, body: object) =>
    authRoute.POST(http(`/api/auth/admin/${path}`, U.admin.cookie, { method: "POST", body: JSON.stringify(body) }));
  const sessionsBefore = await prisma.session.count({ where: { userId: U.warga.id } });

  assert.equal((await post("create-user", { email, password: PASS, name: "x", role: "petugas" })).status, 404);
  assert.equal((await post("set-role", { userId: U.warga.id, role: "petugas" })).status, 404);
  const imp = await post("impersonate-user", { userId: U.warga.id });
  assert.equal(imp.status, 404);
  assert.equal(imp.headers.getSetCookie().length, 0);

  assert.equal(await prisma.user.count({ where: { email } }), 0);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: U.warga.id } })).role, "warga");
  assert.equal(await prisma.session.count({ where: { userId: U.warga.id } }), sessionsBefore);
});

test("sign-in email, sesi, dan kolom role tetap bekerja", async () => {
  for (const [who, role] of [["warga", "warga"], ["admin", "admin"]]) {
    const res = await authRoute.GET(http("/api/auth/get-session", U[who].cookie));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body?.user?.email, U[who].email);
    assert.equal(body?.user?.role, role);
    const user = await getUser(new Headers({ cookie: U[who].cookie }));
    assert.deepEqual(user, { id: U[who].id, role });
  }
  // kata sandi salah tetap ditolak (bukan 404): rute auth biasa tidak ikut tertutup
  const bad = await authRoute.POST(http("/api/auth/sign-in/email", "", { method: "POST", body: JSON.stringify({ email: U.warga.email, password: "salah-salah-123" }) }));
  assert.equal(bad.status, 401);
});
