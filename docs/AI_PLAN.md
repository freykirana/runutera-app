# Rencana Arsitektur & Kontrak Modul AI — Runutera

Dokumen ini adalah acuan ringkas untuk pengembangan **4 modul asisten AI (human-in-the-loop)** Runutera di branch `ai`. Dirancang agar setiap pengembang maupun model AI di sesi baru cukup membaca dokumen ini dan [`lib/ai/types.ts`](../lib/ai/types.ts) tanpa harus memindai ulang seluruh repositori atau branch `origin/backend`.

---

## 1. Prinsip Utama & Ketahanan (Fallback)

1. **Human-in-the-loop (Asisten, bukan pengambil keputusan):**
   - AI hanya menghasilkan saran/draf.
   - **Petugas** yang menilai kelengkapan berkas (A02), menyetujui draf eskalasi sebelum dicetak/dikirim (A03), dan memutuskan apakah dua kasus `berkaitan` atau `berbeda` (A04).
   - **Warga** tetap melihat siapa yang mengesahkan perubahan status.
2. **Server-side & Non-blocking:**
   - Seluruh modul AI berjalan di sisi server (tidak ada API key di klien).
   - Kegagalan/timeout/matinya layanan AI **tidak boleh** memblokir alur inti (pengajuan resi, perubahan tahap, tenggat SLA, hash-chain, atau dasbor publik).
3. **Fail-Closed untuk Keamanan & Privasi:**
   - **A02:** Jika OCR atau penyamaran NIK/No. HP gagal, salinan **ditahan** (`copyStatus = "ditahan"`), bukan diterbitkan dalam kondisi bocor.
   - **A03:** Jika verifikasi hash-chain riwayat berstatus `rusak`, proses eskalasi **ditahan** menunggu pemeriksaan petugas.
   - **A01:** Jika dokumen SOP tidak memuat jawaban atau terdapat konflik antar sumber, sistem menolak mengarang jawaban dan menampilkan alasan serta kanal konfirmasi resmi.
4. **Hybrid Free Tier (Hemat Token & Deterministik):**
   - **A02 (Sensor Privasi)** & **A04 (Detektor Duplikasi)** & **Retrieval A01** berjalan **100% lokal/deterministik (0 token LLM)** demi privasi (tidak mengirim PII ke pihak ketiga), kecepatan, dan hasil uji yang konsisten.
   - **LLM Free Tier** (default: Gemini API via header `x-goog-api-key`, alternatif: Groq) hanya dipakai untuk merangkai jawaban bersitasi A01 dan memoles narasi formal surat eskalasi A03 (1 kali per kejadian keterlambatan).

---

## 2. Sinkronisasi dengan Skema `origin/backend`

Kontrak di [`lib/ai/types.ts`](../lib/ai/types.ts) diselaraskan langsung dengan `prisma/schema.prisma` di branch `origin/backend` (Tahap 1–5):

| Model Prisma (`origin/backend`) | Field Kunci untuk AI | Dipakai Oleh |
| :--- | :--- | :--- |
| `AiModule` | `module` (`A01`..`A04`), `enabled` (`boolean`) — dikontrol via `scripts/ai.ts` (`npm run ai`) | Semua modul |
| `AiJob` (`ai_job`) | `module` (`A02\|A03\|A04`), `subjectId`, `inputVersion`, `status` (`antre\|berjalan\|selesai\|gagal\|timed_out`), `attempts`, `deadlineAt`, `result` (`Json`), `error`; unik `(module, subjectId, inputVersion)` | Worker A02, A03, A04 |
| `SopVersion` | `serviceCode` (`REAKTIVASI_PBI_JKN`), `regionCode` (`3374`), `version` (`2026-1`), `url`, `unitCode` (`DINSOS_SMG`), `requirements` (`String[]`), `effectiveFrom` | A01 TanyaSOP + fallback `/api/panduan` |
| `Case` & `CaseDetail` | `Case`: `id`, `receipt`, `ownerId`, `serviceCode`, `regionCode`, `unitCode`, `stage`, `createdAt`. `CaseDetail`: `formData` (`Json`: `nama`, `nik`, `noHp`, `alamat`, `keperluan`), `note` (`String?`) | A02, A04 |
| `CaseEvent` & `VerificationResult` | `CaseEvent` append-only tanpa teks bebas/PII: `seq`, `occurredAt`, `actorRole`, `stage`, `reasonCode`, `destinationCode`, `evidenceSha256`, `hash`, `prevHash`. `VerificationResult`: `status` (`utuh\|rusak`), `reason`, `checkedSeq` | A03 Smart Escalation |
| `StageDeadline`, `OverdueMarker`, `EscalationDraft` | `EscalationDraft`: `deadlineId` (unik → idempoten 1 draf/keterlambatan), `status` (`draf\|disetujui\|dikirim`), `content` (`Json?`), `reviewedById`, `approvedAt`, `sentEvidenceId`. Hook `ensureOverdue()` di `lib/history.ts` menandai `Tahap 8: ai_job A03`. | A03 Smart Escalation |
| `FileAttachment` & `FileData` | `kind` (`asli\|salinan`), `sourceId`, `filename`, `mimeType`, `size`, `sha256`, `copyStatus` (`ditahan\|diperiksa\|dibagikan`), `FileData.bytes` | A02 Pre-Check & Sensor Privasi |
| `DuplicatePair` | `caseAId`, `caseBId` (unik), `reason`, `decision` (`berkaitan\|berbeda`), `decidedById`, `decidedAt` | A04 Detektor Duplikasi |
| `Evidence` | `kind` (`penyerahan\|hasil\|pengiriman_draf`), `reference`, `sha256`, `confirmsActive` | A03 (bukti pengiriman draf) |

Nilai `Stage` backend: `DIAJUKAN`, `PEMERIKSAAN`, `PERLU_PERBAIKAN`, `DITERUSKAN`, `HASIL_TERKONFIRMASI`, `DITUTUP_BERALASAN`.

---

## 3. Spesifikasi & Kasus Uji 4 Modul AI

### A01 — TanyaSOP (RAG Bersitasi)
- **Input:** Pertanyaan warga + konteks `serviceCode`, `regionCode`, `sopVersion`.
- **Alur:** Filter potongan dokumen SOP sesuai layanan/wilayah/versi → retrieval lokal → cek kecukupan & konflik sumber → rangkai jawaban bersitasi (menautkan judul + pasal/halaman + URL) via LLM Free Tier.
- **Kasus uji wajib:**
  1. `"Apa saja syaratnya?"` → menjawab syarat sesuai SOP dan menautkan bagian syarat.
  2. `"Pasti aktif besok?"` → menolak menjanjikan tanggal pasti, menjelaskan bahwa waktu aktivasi menunggu konfirmasi instansi + kanal konfirmasi.
  3. **Fallback AI mati:** Mengembalikan daftar panduan statis, FAQ, dan syarat resmi (`requirements` + `url` SOP).

### A02 — Pre-Check Berkas & Sensor Privasi
- **Input:** Berkas unggahan (gambar/PDF/teks) + catatan bebas kasus (`CaseDetail.note`).
- **Alur:**
  1. Ekstraksi teks / OCR + klasifikasi jenis berkas (`kartu-keluarga`, `surat-keterangan-fktp`, lainnya) & saran kelengkapan.
  2. Penyamaran deterministik **NIK (16 digit)** dan **No. HP Indonesia** pada teks, catatan bebas, lapisan OCR, gambar (kotak redaksi piksel), dan penghapusan metadata (EXIF/PDF Info/XMP).
  3. Verifikasi pasca-redaksi: pastikan nomor sensitif tidak lagi muncul pada teks/lapisan ekstrak.
  4. Jika pembacaan/redaksi gagal → **salinan ditahan** (`copyStatus = "ditahan"`). Berkas asli selalu privat hanya untuk petugas berizin.
- **Kasus uji wajib:**
  1. Nomor NIK & No. HP uji tidak terbaca saat salinan dilihat, disalin, atau diekstrak.
  2. Kegagalan OCR/redaksi menghasilkan `copyStatus = "ditahan"` (fail-closed) agar petugas memeriksa berkas asli secara sengaja dan menyiapkan salinan manual.

### A03 — Smart Escalation
- **Input:** Kasus + `StageDeadline` yang terlambat + daftar `CaseEvent` + hasil `VerificationResult`.
- **Alur:**
  1. Cek verifikasi riwayat: jika `status !== "utuh"`, **tahan** proses (`status = "ditahan"`) menunggu pemeriksaan petugas.
  2. Susun kronologi terverifikasi dari `CaseEvent` dan pastikan bersih dari PII (terapkan filter privasi A02 sebagai *defense-in-depth*).
  3. Idempoten: kunci unik `deadlineId` → pemeriksaan tenggat berulang hanya menghasilkan **1 draf**.
  4. Mode AI menyusun ringkasan formal lewat LLM Free Tier; Mode fallback AI mati mengisi templat baku langsung dari riwayat terverifikasi.
  5. Status `dikirim` **wajib** menyertakan `sentEvidenceId` (bukti pengiriman).
- **Kasus uji wajib:**
  1. Dua pemeriksaan tenggat pada instans tahap yang sama hanya menghasilkan 1 draf.
  2. Petugas dapat mengoreksi dan menyetujui draf sebelum dicetak/dikirim.
  3. Saat AI mati, draf PDF tetap terisi otomatis dari templat + riwayat terverifikasi.
  4. Saat verifikasi riwayat `rusak`, eskalasi ditahan.

### A04 — Detektor Duplikasi Kasus
- **Input:** Kasus target + daftar kasus lain **hanya dalam lingkup `unitCode` petugas yang sama**.
- **Alur:** Normalisasi NIK, No. HP (`0812-9999-0002` ≡ `081299990002` ≡ `+628129999002`), nama, alamat, layanan, serta selisih waktu/periode → hasilkan kandidat pasangan `(caseAId, caseBId)` beserta alasan kemiripan yang jelas. Tidak pernah memblokir hak atau resi pemohon.
- **Kasus uji wajib:**
  1. Dua pengajuan `Budi Santoso` pada kejadian/periode yang sama (seperti di `prisma/seed.ts`) menghasilkan 1 pasang kandidat dengan alasan spesifik.
  2. Dua pengajuan mirip dari periode berbeda dapat ditandai `berbeda` oleh petugas tanpa memengaruhi layanan/resi masing-masing.
  3. Kasus dari `unitCode` lain tidak pernah bocor ke hasil saran petugas.
  4. **Fallback AI mati:** Petugas memakai pencarian manual di antrean unitnya.

---

## 4. Peta Folder & Cicilan Pengerjaan (Nol Konflik)

Seluruh kode AI ditempatkan di direktori terisolasi hingga branch `backend` di-merge ke `main`:

```text
docs/
  AI_PLAN.md              # Dokumen ini
data/
  sop/                    # Korpus dokumen SOP resmi berversi (Cicilan 4)
lib/
  ai/
    types.ts              # Kontrak tipe A01-A04 + LlmProvider (Cicilan 1)
    config.ts             # Validasi env & toggle modul (Cicilan 1)
    llm.ts                # Provider Gemini Free Tier / Groq / Mock (Cicilan 1)
    index.ts              # Barrel export (Cicilan 1)
    a04-duplikasi.ts      # Detektor duplikasi (Cicilan 2)
    a02-redact.ts         # Sensor privasi NIK/HP teks & metadata (Cicilan 3)
    a02-precheck.ts       # Pre-check berkas & fail-closed (Cicilan 3)
    a01-tanyasop.ts       # RAG bersitasi & fallback panduan (Cicilan 4)
    a03-eskalasi.ts       # Kronologi bebas PII, idempoten & templat PDF (Cicilan 5)
tests/
  ai/                     # Unit test Node built-in (`node --test`) per modul
```

**Progres Cicilan:**
- [x] **Cicilan 1:** Fondasi AI (`docs/AI_PLAN.md`, `lib/ai/types.ts`, `lib/ai/config.ts`, `lib/ai/llm.ts`, `lib/ai/index.ts`).
- [x] **Cicilan 2:** A04 Detektor Duplikasi + unit test (`lib/ai/a04-duplikasi.ts`, `tests/ai/a04-duplikasi.test.ts`).
- [x] **Cicilan 3:** A02 Pre-Check Berkas & Sensor Privasi + unit test (`lib/ai/a02-redact.ts`, `lib/ai/a02-precheck.ts`, `tests/ai/a02-precheck.test.ts`). Catatan: OCR/gambar/PDF sungguhan (ekstraksi teks & redaksi piksel) disambungkan di Cicilan 6; modul ini menerima teks/token OCR dan menghasilkan teks tersensor + kotak redaksi.
- [x] **Cicilan 4:** A01 TanyaSOP + korpus SOP resmi Kota Semarang (`data/sop/reaktivasi-pbi-jkn-3374.json`, `data/sop/SOURCES.md`, `lib/ai/a01-tanyasop.ts`, `tests/ai/a01-tanyasop.test.ts`).
- [x] **Cicilan 5:** A03 Smart Escalation + templat siap PDF + unit test (`lib/ai/a03-eskalasi.ts`, `tests/ai/a03-eskalasi.test.ts`). Catatan: komponen render PDF `@react-pdf/renderer` dan hook ke `EscalationDraft`/`AiJob` disambungkan di Cicilan 6 setelah sinkron dengan `main`.
- [x] **Cicilan 6 (Bagian 1 — Adapter & Evaluasi Berlabel, 0 dependensi baru):** Dukungan `AbortSignal` di klien LLM (`lib/ai/llm.ts`), ekstraktor/redaktor PDF teks murni (`lib/ai/a02-pdf.ts`), adapter 4 fungsi murni `a01`–`a04` (`lib/ai/backend-adapter.ts`), unit test adapter (`tests/ai/backend-adapter.test.ts`), dan suite evaluasi berlabel sesuai Lampiran 9 (`tests/ai/evaluation-benchmark.test.ts`).
- [x] **Cicilan 6 (Bagian 2 — OCR Lokal Gambar & PDF Modern):** Pemrosesan OCR lokal offline (`data/ocr/ind.traineddata.gz`, `tesseract.js` WASM) + redaksi piksel & hapus metadata EXIF (`sharp`) dengan verifikasi OCR lapis kedua di `lib/ai/a02-image.ts`, fallback ekstraksi PDF modern (`unpdf`) di `lib/ai/a02-pdf.ts`, serta uji nyata PNG/JPEG+EXIF/PDF modern di `tests/ai/a02-image-ocr.test.ts`. Catatan deploy Tahap 9 (Vercel): disarankan menambahkan `serverExternalPackages: ["sharp", "tesseract.js"]` di `next.config.ts`.

---

## 5. Verification Plan

### Functional Verification
- Kompilasi TypeScript ketat (`npx tsc --noEmit`) pada seluruh file `lib/ai/` dan `tests/ai/`.
- Unit test otomatis (`node --test`) mencakup alur normal AI hidup, alur fallback AI mati, kasus gagal/timeout, dan batas akses unit.
- Linting (`npm run lint`) bebas error.

### Automated Security Check
- **Security Scanner**: Run a scan on all newly created files to identify common vulnerabilities (e.g., XSS, SQL injection, hardcoded secrets, SSRF, unsafe credential handling). If findings are detected, auto-apply the fix and document the results.
- **Security Audit**: Audit the new code for design-level security issues (input validation, secrets handling via HTTP headers instead of URL query strings, PII redaction & no-PII logging, strict HTTPS allow-list for LLM endpoints, fail-closed defaults, RBAC/unit scoping). Document findings and remediations in the `walkthrough.md` artifact using the `generate-security-audit-report` skill.
