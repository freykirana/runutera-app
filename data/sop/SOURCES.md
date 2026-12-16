# Daftar Sumber Resmi SOP & Status Verifikasi — Reaktivasi PBI JKN Kota Semarang

Seluruh isi korpus di [`reaktivasi-pbi-jkn-3374.json`](./reaktivasi-pbi-jkn-3374.json) dicocokkan langsung dengan dokumen resmi Pemerintah Republik Indonesia dan Pemerintah Kota Semarang (bukan placeholder).

## 1. Sumber Primer yang Diverifikasi

| Kode | Dokumen Resmi | Nomor / Tanggal | Tautan Resmi |
| :--- | :--- | :--- | :--- |
| **SRC-PPID** | Panduan PPID Kota Semarang: *Cara Reaktivasi Kepesertaan BPJS Kesehatan PBI yang Tidak Aktif* | Terbit 18 Februari 2026 | https://ppid.semarangkota.go.id/cara-reaktivasi-kepesertaan-bpjs-kesehatan-pbi-yang-tidak-aktif/ |
| **SRC-DINSOS-SK** | Keputusan Kepala Dinas Sosial Kota Semarang tentang Standar Pelayanan Dinas Sosial Kota Semarang (Lampiran IV: *Standar Pelayanan Reaktifasi PBI dan Rekomendasi UHC*; Lampiran VI: *Standar Pelayanan Puskesos SLRT*) | Nomor `000.8.3.4/1371/2025`, Tanggal 19 Mei 2025 | https://dinsos.semarangkota.go.id/materi/downloadform?id=48 |
| **SRC-DINSOS-L4** | Lampiran IV Terpisah: *Standar Pelayanan Reaktifasi PBI dan Rekomendasi UHC* (memuat butir No. 16 Masa Berlaku Dokumen & No. 17 Waktu Pelayanan Loket) | Dinas Sosial Kota Semarang (PDF scan tanpa nomor/tanggal SK, unggah 25 Juli 2024) | https://dinsos.semarangkota.go.id/materi/downloadform?id=43 |
| **SRC-PERMENSOS** | Peraturan Menteri Sosial RI tentang *Persyaratan dan Tata Cara Perubahan Data Penerima Bantuan Iuran Jaminan Kesehatan* | Nomor 3 Tahun 2026, Ditetapkan 19 Januari 2026, Diundangkan 22 Januari 2026 (BNRI 2026 No. 50; mencabut Permensos No. 21 Tahun 2019) | https://peraturan.bpk.go.id/Details/344537/permensos-no-3-tahun-2026 (PDF: https://peraturan.bpk.go.id/Download/407801/permensos-no-3-tahun-2026.pdf) |

---

## 2. Tabel Audit Verifikasi per Potongan (`chunks`)

| # | `chunk.id` | Sumber Primer & Lokasi | Status Verifikasi | Catatan Audit |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `ppid-smg-2026-langkah` | **SRC-PPID**, bagian *Langkah Reaktivasi JKN PBI JK* | **Terverifikasi** | Cocok langsung dengan artikel PPID Semarang (18 Feb 2026). |
| 2 | `dinsos-smg-l4-dasar-hukum` | **SRC-DINSOS-SK**, Lampiran IV No. 1, hal. 17 | **Terverifikasi** | Seluruh 10 poin dasar hukum (termasuk Permensos 21/2019 & DTKS) cocok dengan PDF SK hal. 17. |
| 3 | `ppid-smg-2026-alih-segmen` | **SRC-PPID**, bagian *Alih Segmen Kepesertaan JKN PBI JK* | **Terverifikasi** | Cocok langsung (JKN Mandiri aktif hari yang sama tanpa masa tunggu 14 hari; PPU ditanggung pemberi kerja). |
| 4 | `dinsos-smg-l4-syarat` | **SRC-DINSOS-SK**, Lampiran IV No. 2, hal. 18 | **Terverifikasi** | Cocok langsung dengan daftar persyaratan Layanan Reaktifasi PBI/UHC dan Pengaduan/Back Office. |
| 5 | `dinsos-smg-l4-prosedur` | **SRC-DINSOS-SK**, Lampiran IV No. 3, hal. 18–19 | **Terverifikasi** | Cocok langsung (alur SIKS-NG, SIM-UHC, BPJS, UHC, PNS/TNI/POLRI, PPU). |
| 6 | `dinsos-smg-l4-waktu-biaya-produk` | **SRC-DINSOS-SK**, Lampiran IV No. 4–6, hal. 19 | **Terverifikasi** | Cocok langsung (30 menit setiap hari kerja sejak berkas lengkap, gratis, surat permohonan ke BPJS via Telegram & surat pengantar UHC). |
| 7 | `dinsos-smg-l4-jam-dan-masa-berlaku` | **SRC-DINSOS-L4**, No. 11, 14, 16–17, hal. 4–5 (dibandingkan dengan **SRC-DINSOS-SK** No. 10, hal. 20) | **Terverifikasi parsial — perlu konfirmasi lapangan** | Isi cocok dengan PDF resmi `id=43`, namun PDF tersebut **tidak mencantumkan nomor/tanggal SK** (unggah 25 Jul 2024). Pada SK terbaru Mei 2025 (`id=48`), butir 16 (masa berlaku 1 bulan) & butir 17 (jam loket 08.00–14.00 / Jumat 08.00–12.00) tidak lagi tercantum dan email berubah menjadi `dinsossemarang@gmail.com`. Selain itu, halaman kontak PPID Dinsos menyebut jam kantor 07.00–15.00 WIB. |
| 8 | `dinsos-smg-l6-slrt` | **SRC-DINSOS-SK**, Lampiran VI No. 2–6, hal. 28–29 | **Terverifikasi** | Cocok langsung (istilah tetap `DTKS` sesuai bunyi dokumen asli Mei 2025; syarat KK + SKTM kelurahan, resi keluhan FO, 30 menit, gratis). |
| 9 | `permensos-3-2026-pasal-4-7` | **SRC-PERMENSOS**, Pasal 4, Pasal 7, Pasal 32, hal. 5–6 & 18 | **Terverifikasi** | Cocok langsung dengan PDF JDIH BPK (DTSEN, syarat WNI/NIK, pencabutan Permensos 21/2019). |
| 10 | `permensos-3-2026-pasal-20` | **SRC-PERMENSOS**, Pasal 20 ayat (1)–(11), hal. 12–13 | **Terverifikasi** | Cocok langsung (mekanisme surat faskes + surat Dinsos → BPJS Kesehatan → aktivasi & penetapan Kemensos). |
| 11 | `permensos-3-2026-pasal-21` | **SRC-PERMENSOS**, Pasal 21 ayat (1)–(6), hal. 13–14 | **Terverifikasi** | Cocok langsung (batas 6 bulan, perbaikan 2 periode DTSEN, pengecualian penyakit kronis/katastropik surat dokter, batas pengaktifan ulang 1 kali). |
| 12 | `permensos-3-2026-pasal-27-30` | **SRC-PERMENSOS**, Pasal 27–30, hal. 16–18 | **Terverifikasi** | Cocok langsung (perubahan domisili/nama/tgl lahir/jenis kelamin/NIK bayi ibu PBI, bersumber Dukcapil, verifikasi & validasi DTSEN). |

**Ringkasan status verifikasi:** **11 dari 12 potongan terverifikasi penuh** dari dokumen primer resmi bertanggal/bernomor; **1 potongan (`dinsos-smg-l4-jam-dan-masa-berlaku`)** terverifikasi dari PDF resmi portal Dinsos (`id=43`) tetapi ditandai **perlu konfirmasi lapangan** sebelum uji warga karena tidak bernomor SK dan butir jam loket/masa berlakunya tidak muncul di SK Mei 2025 (`id=48`). Tidak ada lagi teks placeholder maupun catatan editorial tambahan di dalam `content` potongan SOP.

---

## 3. Catatan Perbedaan Nyata Antar Sumber Resmi (Untuk Deteksi Konflik A01)

1. **Kelengkapan berkas syarat:**
   - **PPID Kota Semarang (18 Feb 2026)** menyebutkan **Kartu Keluarga (KK)** dan **Surat Keterangan Membutuhkan Layanan Kesehatan dari FKTP**.
   - **SK Standar Pelayanan Dinsos Kota Semarang No. 000.8.3.4/1371/2025 Lampiran IV (19 Mei 2025)** merinci: **Fotokopi KTP**, **Fotokopi KK**, **Surat Domisili RT/RW atau DPP-5 dari Kelurahan**, serta **Surat Rujukan/Sakit/Hamil/Kontrol dsb (jika rawat jalan/inap)**.
2. **Pembaruan dasar hukum & basis data (DTKS → DTSEN):**
   - **SK Dinsos Kota Semarang (19 Mei 2025)** masih mencantumkan dasar hukum **Permensos No. 21 Tahun 2019** dan istilah **DTKS**.
   - **Permensos No. 3 Tahun 2026 (diundangkan 22 Jan 2026, Pasal 32)** resmi mencabut Permensos No. 21 Tahun 2019 dan menetapkan **DTSEN** sebagai sumber data PBI Jaminan Kesehatan.
3. **Batas waktu 30 menit vs waktu aktivasi BPJS Kesehatan:**
   - Standar **30 menit** pada Lampiran IV SK Dinsos Kota Semarang berlaku untuk penyelesaian layanan administratif keluaran surat di loket Dinas Sosial sejak berkas dinyatakan lengkap.
   - Tidak ada satu pun dokumen yang menetapkan jaminan tanggal pasti aktivasi akhir pada sistem BPJS Kesehatan (ditangani guardrail `tidak_dapat_dipastikan` di `lib/ai/a01-tanyasop.ts`).
