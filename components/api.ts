// Halaman server membaca data lewat handler API yang sama (aturan akses dan bentuk data tetap dari backend),
// dengan cookie permintaan ini, tanpa memanggil jaringan.
import { headers } from "next/headers";

export async function bacaApi<T, P = Record<string, never>>(
  handler: (req: Request, ctx: { params: Promise<P> }) => Promise<Response>, path: string, params = {} as P,
) {
  const res = await handler(new Request(new URL(path, "http://runutera.local"), { headers: await headers() }), { params: Promise.resolve(params) });
  return { status: res.status, data: (await res.json()) as T };
}
