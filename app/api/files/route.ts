import { withUser } from "@/lib/access";
import { readUpload, uploadDraft } from "@/lib/files";

// Unggah dulu, satu berkas per permintaan; ID-nya dikirim lewat fileIds saat mengajukan atau memperbaiki
export async function POST(req: Request) {
  return withUser(req, async (user) => Response.json(await uploadDraft(user, (await readUpload(req)).file), { status: 201 }));
}
