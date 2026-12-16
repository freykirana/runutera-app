// Modul AI TIRUAN untuk Tahap 8: tanpa jaringan, tanpa LLM. Diganti adapter tim AI lewat satu impor di lib/ai-runner.ts.
// Atur lewat stub.mode di tes, atau variabel lingkungan AI_STUB=sukses|lambat|gagal untuk server.
import type { AiModule, AiModules } from "../ai-runner";

type Mode = "sukses" | "lambat" | "gagal";
const initial = (["lambat", "gagal"].find((m) => m === process.env.AI_STUB) ?? "sukses") as Mode;

export const stub = {
  mode: { A01: initial, A02: initial, A03: initial, A04: initial } as Record<AiModule, Mode>,
  slowMs: 120_000, // mode lambat sengaja mengabaikan `signal`, seperti modul yang tidak patuh
  onCall: undefined as ((module: AiModule, input: unknown) => void) | undefined,
  output: {} as { [M in AiModule]?: unknown }, // ganti keluaran bawaan, termasuk dengan bentuk yang salah
};

async function play<M extends AiModule, T>(module: M, input: unknown, output: T): Promise<T> {
  const mode = stub.mode[module];
  const result = (stub.output[module] ?? output) as T;
  stub.onCall?.(module, input);
  if (mode === "gagal") throw new Error("modul tiruan gagal");
  if (mode === "lambat") await new Promise((r) => setTimeout(r, stub.slowMs));
  return result;
}

export const a01: AiModules["a01"] = (input) => play("A01", input, {
  answer: "[TIRUAN] Bawa Kartu Keluarga dan surat keterangan dari fasilitas kesehatan tingkat pertama.",
  sources: [{ title: "Panduan PPID Kota Semarang", url: "https://ppid.semarangkota.go.id/", section: "Syarat" }],
  reason: null,
});

export const a02: AiModules["a02"] = (input) => play("A02", input, {
  documentType: "[TIRUAN] Kartu Keluarga",
  suggestion: "[TIRUAN] Berkas terbaca dan tampak lengkap.",
  // bukan turunan berkas asli, jadi tidak mungkin memuat datanya
  redacted: { bytes: new TextEncoder().encode("%PDF-1.4\n% salinan tiruan, tanpa isi berkas asli\n%%EOF\n"), mimeType: "application/pdf" },
});

export const a03: AiModules["a03"] = (input) => play("A03", input, {
  followUp: `[TIRUAN] Tahap ${input.stage} terlambat ${input.overdueMinutes} menit. Mohon segera ditindaklanjuti.`,
});

// Tiruan menyarankan setiap kandidat yang isiannya sama persis pada kolom nama
export const a04: AiModules["a04"] = (input) => play("A04", input, input.candidates
  .filter((c) => c.formData.nama && c.formData.nama === input.target.formData.nama)
  .map((c) => ({ caseId: c.caseId, reason: "[TIRUAN] Nama pemohon sama" })));
