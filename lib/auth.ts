import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { admin } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { prisma } from "./prisma";

// Plugin admin tetap dipakai untuk kolom role dan auth.api.createUser di seed; jalur HTTP-nya ditutup (404).
// Pencocokan persis: path admin baru di versi Better Auth berikutnya harus ditambahkan di sini.
export const ADMIN_PATHS = [
  "ban-user", "unban-user", "create-user", "get-user", "update-user", "remove-user",
  "list-users", "set-role", "set-user-password", "has-permission",
  "list-user-sessions", "revoke-user-session", "revoke-user-sessions",
  "impersonate-user", "stop-impersonating",
].map((p) => `/admin/${p}`);

// cookieCache sengaja tidak dinyalakan: sesi yang dicabut harus langsung tidak berlaku
export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: { enabled: true, disableSignUp: true },
  disabledPaths: ADMIN_PATHS,
  plugins: [admin(), nextCookies()], // nextCookies harus paling akhir
});
