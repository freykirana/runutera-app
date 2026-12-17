# Runutera

Pelacak pengajuan layanan publik dengan kasus demo Reaktivasi PBI JKN di Dinas Sosial Kota Semarang, dibuat untuk kompetisi Smart Governance (SDG 16). Semua data demo fiktif.

## Masalah dan cara kerja

Pemohon sering harus datang berulang kali ke loket hanya untuk menanyakan kabar berkasnya. Di Runutera setiap pengajuan mendapat nomor resi dan melewati tahap yang sama untuk semua orang: Diajukan, Pemeriksaan, Perlu perbaikan, Diteruskan, lalu berakhir di Hasil terkonfirmasi atau Ditutup beralasan. Target waktu dihitung dalam jam kantor saat data dibaca, tanpa tugas terjadwal, sehingga sisa waktu dan keterlambatan selalu sesuai jam saat itu. Setiap perpindahan tahap dicatat sebagai peristiwa yang terhubung lewat rantai hash, dan ringkasan rantai itu disimpan sebagai checkpoint bertanda tangan Ed25519 di database terpisah, jadi perubahan riwayat bisa dikenali.

## Peran

- **Warga** mengajukan permohonan, memantau resi, mengirim perbaikan, dan memberi izin kepada pendamping.
- **Pendamping** melihat dan membantu kasus yang diizinkan warga, tanpa melihat data pribadi dalam berkas asli.
- **Petugas** memeriksa antrean unitnya, mengubah tahap dengan alasan dan bukti, dan mengunduh PDF surat eskalasi.

Tidak ada peran admin. PDF eskalasi hanya bisa diunduh petugas; warga dan pendamping tidak bisa.

## Teknologi

- Next.js 16.5.1, React 19.3.1, TypeScript 5, Tailwind CSS 4.3.3
- PostgreSQL 18 (Docker), Prisma 7.10 dengan `@prisma/adapter-pg`
- Better Auth 1.7 untuk masuk dan sesi
- `@react-pdf/renderer` 4 untuk PDF eskalasi
- tesseract.js 7.0.0, sharp 0.35.6, dan unpdf 3.1.0 untuk OCR dan penyamaran berkas (modul A02), semuanya berjalan lokal
- Uji memakai `node:test` lewat tsx

## Menjalankan di komputer sendiri

Butuh Node.js 22.12 atau lebih baru dan Docker. Perintah di bawah untuk Git Bash, atau terminal Linux dan macOS.

1. Pasang dependensi:

   ```bash
   npm install
   ```

2. Nyalakan database. PostgreSQL berjalan di port 5433, dengan peran pemilik `owner` seperti di `docker-compose.yml`.

   ```bash
   docker compose up -d
   ```

3. Buat peran aplikasi `app`, peran checkpoint `cp`, dan database pendukung (sekali saja). Pilih sendiri kata sandi kedua peran itu:

   ```bash
   q() { docker compose exec -T db psql -U owner -d "$1"; }
   echo "CREATE ROLE app LOGIN PASSWORD '<sandi-app>'; CREATE ROLE cp LOGIN PASSWORD '<sandi-cp>';" | q runutera
   for d in checkpoint runutera_test checkpoint_test; do echo "CREATE DATABASE $d;" | q runutera; done
   for d in checkpoint checkpoint_test; do q $d < db/checkpoint.sql; done
   ```

   Di PowerShell, seluruh langkah ini menjadi:

   ```powershell
   function q($db) { $input | docker compose exec -T db psql -U owner -d $db }
   "CREATE ROLE app LOGIN PASSWORD '<sandi-app>'; CREATE ROLE cp LOGIN PASSWORD '<sandi-cp>';" | q runutera
   foreach ($d in "checkpoint", "runutera_test", "checkpoint_test") { "CREATE DATABASE $d;" | q runutera }
   foreach ($d in "checkpoint", "checkpoint_test") { Get-Content db/checkpoint.sql | q $d }
   ```

4. Buat berkas `.env` di akar repo. Repo ini tidak menyertakan `.env.example`, jadi isi sendiri variabel berikut. Alamat database memakai bentuk `postgresql://<peran>:<sandi>@localhost:5433/<database>`.

   | Variabel | Isi |
   |---|---|
   | `DATABASE_URL` | database `runutera`, peran `app` |
   | `MIGRATE_URL` | database `runutera`, peran `owner` (hanya untuk migrasi dan seed) |
   | `CHECKPOINT_URL` | database `checkpoint`, peran `cp` |
   | `BETTER_AUTH_URL` | alamat aplikasi lokal, `http://localhost:3000` |
   | `BETTER_AUTH_SECRET` | string acak panjang buatan sendiri |
   | `CHECKPOINT_PRIVATE_KEY` | kunci privat Ed25519 (PKCS8, base64) buatan sendiri |

   Contoh cara membuat dua nilai terakhir:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   node -e "console.log(require('crypto').generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))"
   ```

   `.env` tidak ikut Git. Isinya hanya alamat lokal; jangan pernah mengisinya dengan alamat database online saat menjalankan seed atau uji.

5. Jalankan migrasi, buat klien Prisma, lalu isi data demo. Prisma 7 tidak menjalankan `generate` dan seed secara otomatis.

   ```bash
   npx prisma migrate deploy
   npx prisma generate
   npx prisma db seed
   ```

6. Jalankan aplikasi, lalu buka http://localhost:3000:

   ```bash
   npm run dev
   ```

   Untuk build produksi lokal: `npm run build`, lalu `npm start`.

7. Untuk uji, buat `.env.test` berisi empat variabel yang menunjuk ke database uji: `DATABASE_URL` (`runutera_test`, peran `app`), `MIGRATE_URL` (`runutera_test`, peran `owner`), `CHECKPOINT_URL` (`checkpoint_test`, peran `cp`), dan `CHECKPOINT_MIGRATE_URL` (`checkpoint_test`, peran `owner`). Variabel lain diambil dari `.env`. Uji menolak berjalan bila salah satu alamat bukan `localhost` atau nama databasenya tidak berakhiran `_test`, dan setiap kali dijalankan uji mengosongkan kedua database itu.

   ```bash
   npm test
   npm run test:alur
   ```

   `npm test` menjalankan semua uji di `tests/`. `npm run test:alur` menjalankan satu kasus penuh dari pengajuan sampai hasil terkonfirmasi. Hentikan `npm start` dulu sebelum `test:alur`, karena keduanya memakai folder `.next` yang sama.

## Akun demo

Seed membuat lima akun:

| Akun | Peran |
|---|---|
| `warga1@runutera.test` | warga |
| `warga2@runutera.test` | warga |
| `pendamping@runutera.test` | pendamping |
| `petugas.dinsos@runutera.test` | petugas, Dinsos Kota Semarang |
| `petugas.dukcapil@runutera.test` | petugas, Dukcapil Kota Semarang |

Kata sandi bawaannya ada di `prisma/seed.ts` dan hanya untuk komputer lokal. Kata sandi lain bisa dipakai lewat variabel `SEED_PASSWORD` saat seed dijalankan. Seed juga membuat akun pemohon tanpa kata sandi untuk mengisi dasbor; akun itu tidak bisa dipakai masuk.

## Modul AI

Ada empat modul: A01 menjawab pertanyaan tentang SOP layanan, A02 memeriksa berkas dan membuat salinan yang menyamarkan NIK dan nomor HP, A03 menyusun draf surat eskalasi, dan A04 menandai pengajuan yang mirip. Setelah seed, keempatnya mati dan aplikasi tetap berjalan lewat jalur manual.

```bash
npm run ai                 # lihat status
npm run ai -- A01 on       # nyalakan satu modul
npm run ai -- all off      # matikan semua
```

A02 tidak boleh dinyalakan di server online. Modul ini memproses berkas asli yang memuat NIK dan nomor HP, dan beberapa syarat keamanannya belum terpenuhi. Nyalakan hanya di komputer lokal.

## Struktur folder

- `app/`: halaman dan Route Handler API
- `components/`: komponen tampilan bersama
- `lib/`: logika backend (tahap, tenggat, riwayat, checkpoint, akses), modul AI di `lib/ai/`
- `prisma/`: skema, migrasi, dan seed
- `db/`: skema database checkpoint
- `scripts/`: sakelar AI dan pemeriksa riwayat
- `tests/`: uji backend dan alur penuh
- `docs/`: catatan rencana modul AI

## Batasan yang diketahui

- Kalender hari libur dan jam kerja hanya berisi data sampai 31 Desember 2027. Mulai tanggal itu tenggat yang masih terbuka tampil "Menunggu informasi tenggat instansi" dan keterlambatan baru tidak tercatat.
- Jam simulasi untuk demo hanya bisa dimajukan, tidak bisa dimundurkan.
- Pendaftaran mandiri ditutup dan atur ulang kata sandi dimatikan. Akun dibuat lewat seed, dan pengguna hanya bisa mengubah kata sandinya sendiri setelah masuk.
