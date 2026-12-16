import { searchQueue, withUser } from "@/lib/access";

// POST, bukan ?q=: kata kuncinya bisa NIK atau nomor HP dan tidak boleh masuk log URL
export async function POST(req: Request) {
  return withUser(req, async (user) => Response.json(await searchQueue(user, (await req.json().catch(() => null))?.query)));
}
