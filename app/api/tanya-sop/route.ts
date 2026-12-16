import { withUser } from "@/lib/access";
import { askSop } from "@/lib/ai-runner";

// Semua peran, tetapi wajib masuk: kuota LLM tidak boleh bisa dihabiskan pengunjung anonim
export async function POST(req: Request) {
  return withUser(req, async () => Response.json(await askSop(await req.json().catch(() => null))));
}
