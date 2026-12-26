# Growdu Backend

Backend Growdu menggunakan NestJS, TypeORM, dan MySQL/MariaDB dari XAMPP.

Untuk deployment Docker production (backend, frontend/Caddy, MySQL, dan HTTPS),
ikuti [docs/deploy-docker.md](docs/deploy-docker.md). Konfigurasinya berada di
`compose.production.yaml`; isi `.env.docker` dari `.env.docker.example`.

Untuk VPS test `growdu.my.id` dan production `growdu.id`, gunakan konfigurasi
terpisah sesuai [docs/environments.md](docs/environments.md): `.env.test` pada
VPS test dan `.env.production` pada VPS production.

Panduan deployment backend dan frontend ke VPS tersedia di
[docs/deploy-vps.md](docs/deploy-vps.md), termasuk Nginx, HTTPS, systemd, migrasi,
penyimpanan file, backup, dan deploy ulang.

## Prasyarat

- Node.js `>= 22.22.3`
- npm
- XAMPP dengan module MySQL aktif

## Menjalankan secara lokal

1. Salin konfigurasi environment:

   ```bash
   cp .env.example .env
   ```

   Di PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Buka XAMPP Control Panel lalu jalankan module **MySQL**.

3. Buat database `growdu` melalui phpMyAdmin, atau jalankan:

   ```powershell
   C:\xampp\mysql\bin\mysql.exe -u root -e "CREATE DATABASE IF NOT EXISTS growdu CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
   ```

4. Install dependency dan jalankan aplikasi:

   ```bash
   npm install
   npm run migration:run
   npm run provision:owner
   npm run provision:platform-admin
   npm run start:dev
   ```

   `provision:owner` membuat tenant awal dan akun OWNER secara atomik. Isi
   `PROVISION_TENANT_NAME`, `PROVISION_OWNER_EMAIL`, dan
   `PROVISION_OWNER_PASSWORD` hanya ketika menjalankan command tersebut. Command
   akan berhenti jika email OWNER sudah terdaftar.

   `provision:platform-admin` membuat akun untuk panel frontend BimbelKit.
   Isi `PLATFORM_ADMIN_EMAIL` dan `PLATFORM_ADMIN_PASSWORD` hanya ketika
   menjalankan command tersebut. Akun ini terpisah dari akun OWNER/Operator
   bimbel dan dapat dibuat lebih dari satu kali menggunakan email berbeda.

API tersedia di `http://localhost:3000/api/v1`.

AdminJS internal tersedia di `http://localhost:3000/backend-admin`. Masuk menggunakan
`ADMIN_EMAIL` dan `ADMIN_PASSWORD` dari `.env`.

Panel Super Admin frontend menggunakan autentikasi API pada
`/api/v1/platform-admin/auth/*`; route UI-nya dikelola oleh aplikasi frontend
di `/admin`.

Dokumentasi Swagger tersedia di `http://localhost:3000/docs`. Swagger
menampilkan seluruh endpoint dan menyediakan fitur **Try it out** untuk menguji
request langsung dari browser.

## Konfigurasi environment

| Variable | Deskripsi | Default |
| --- | --- | --- |
| `NODE_ENV` | Environment aplikasi | `development` |
| `PORT` | Port HTTP | `3000` |
| `API_PREFIX` | Prefix seluruh endpoint | `api/v1` |
| `SWAGGER_ENABLED` | Aktifkan dashboard Swagger | `true` |
| `SWAGGER_PATH` | Path dokumentasi Swagger | `docs` |
| `TRUST_PROXY_HOPS` | Jumlah reverse proxy tepercaya; `1` pada stack Docker privat | `0` |
| `ADMIN_ENABLED` | Muat AdminJS; Docker production menonaktifkannya | `true` |
| `ADMIN_ROOT_PATH` | Path AdminJS internal | `/backend-admin` |
| `ADMIN_EMAIL` | Email untuk login AdminJS | wajib |
| `ADMIN_PASSWORD` | Password AdminJS, minimal 5 karakter | wajib |
| `ADMIN_COOKIE_SECRET` | Secret session AdminJS, minimal 32 karakter | wajib |
| `DB_HOST` | Host MySQL XAMPP | `127.0.0.1` |
| `DB_PORT` | Port MySQL | `3306` |
| `DB_USERNAME` | User MySQL XAMPP | `root` |
| `DB_PASSWORD` | Password MySQL; kosong untuk default XAMPP | kosong |
| `DB_NAME` | Nama database | `growdu` |
| `DB_LOGGING` | Tampilkan query SQL | `false` |
| `DB_POOL_SIZE` | Maksimum koneksi pool | `10` |
| `JWT_ACCESS_SECRET` | Secret penandatangan access token, minimal 32 karakter | wajib |
| `JWT_ISSUER` | JWT issuer yang diterima API | `growdu-backend` |
| `JWT_AUDIENCE` | JWT audience yang diterima API | `growdu-web` |
| `JWT_ACCESS_TTL_SECONDS` | Masa berlaku access token dalam detik | `900` |
| `AUTH_REFRESH_TTL_DAYS` | Masa berlaku refresh session dalam hari | `7` |
| `AUTH_COOKIE_NAME` | Nama cookie refresh token | `growdu_refresh_token` |
| `AUTH_COOKIE_SAME_SITE` | Policy cookie: `lax`, `strict`, atau `none` | `lax` |
| `AUTH_COOKIE_SECURE` | Kirim cookie hanya melalui HTTPS | `false` (`true` di production) |
| `FRONTEND_ORIGINS` | Allowlist origin CORS, dipisahkan koma. Saat `NODE_ENV=development`, origin lokal `http://localhost:<port>` juga diizinkan untuk dev server Vite. | `http://localhost:5174` |
| `PROVISION_TENANT_NAME` | Nama tenant untuk command provisioning | hanya command |
| `PROVISION_OWNER_EMAIL` | Email OWNER untuk command provisioning | hanya command |
| `PLATFORM_ADMIN_EMAIL` | Email super-admin untuk command provisioning | hanya command |
| `PLATFORM_ADMIN_PASSWORD` | Password super-admin 5-128 karakter | hanya command |
| `PROVISION_OWNER_PASSWORD` | Password OWNER 12–128 karakter | hanya command |

Aplikasi akan berhenti saat startup jika konfigurasi wajib tidak valid.
Kredensial `ADMIN_EMAIL`, `ADMIN_PASSWORD`, dan `ADMIN_COOKIE_SECRET` hanya wajib
saat `ADMIN_ENABLED=true`. Flag ini tidak menonaktifkan panel frontend `/admin`.

Untuk production, atur `SWAGGER_ENABLED=false` jika dokumentasi API tidak boleh
diakses publik. Ganti seluruh kredensial AdminJS dan gunakan session store
persisten seperti Redis; konfigurasi bawaan menggunakan memory store yang hanya
sesuai untuk development satu instance.

Konfigurasi tersebut menggunakan kredensial default XAMPP. Jika user `root`
memiliki password, isi `DB_PASSWORD` di `.env`. Jangan gunakan user `root`
tanpa password untuk production.

## Alternatif Docker

File `compose.yaml` tetap tersedia sebagai alternatif. Container memakai port
host `3307` agar tidak bentrok dengan XAMPP pada `3306`. Jika menggunakan
Docker, sesuaikan `DB_PORT`, `DB_USERNAME`, dan `DB_PASSWORD` pada `.env`.

## Migrasi database

Schema database tidak dibuat otomatis (`synchronize` selalu `false`). Gunakan migrasi TypeORM agar setiap perubahan schema dapat ditinjau dan di-rollback.

```bash
# buat migrasi kosong
npm run migration:create -- src/database/migrations/CreateUsers

# generate migrasi dari perubahan entity
npm run migration:generate -- src/database/migrations/InitialSchema

# lihat status migrasi
npm run migration:show

# jalankan / rollback migrasi
npm run migration:run
npm run migration:revert
```

Untuk deployment, build lebih dahulu lalu jalankan `npm run migration:run:prod`.

Migration tidak dijalankan otomatis saat aplikasi dimulai. Untuk memverifikasi
reversibilitas, gunakan command berikut. Command membuat database disposable
dengan nama acak, menjalankan `run → revert → run`, lalu menghapus database itu:

```bash
npm run migration:verify
```

## Pengaturan bimbel

`GET /api/v1/tenants/me` dan `GET /api/v1/tenants/owned` menyertakan
`websiteUrl` (nullable) dan `primaryColor` (HEX `#RRGGBB`, default `#1F8FE5`).
Owner memilih bimbel melalui header `X-Tenant-Id`; akun lain memakai tenant akun.
Tentor dapat membaca identitas dan tema melalui `GET /tenants/me`.

`PATCH /api/v1/tenants/me` memperbarui field yang dikirim saja. Owner dan operator
dengan permission `settings` dapat mengubah data. Website harus URL HTTP(S),
warna dinormalisasi menjadi HEX huruf kapital, dan field kontak opsional dapat
dikosongkan dengan `null`. Nama dan warna tidak menerima `null`.

`POST /api/v1/tenants/me/logo` menerima multipart field `file`: PNG/JPEG persegi,
maksimal 2 MB. Response `201 { logoUrl }` belum mengubah logo tenant; kirim URL
tersebut melalui `PATCH /tenants/me` setelah upload berhasil. File disimpan di
`uploads/tenant-logos` dan disajikan melalui `/uploads`. Upload platform-admin
tetap menerima hingga 5 MB dan memakai layanan penyimpanan yang sama.

Jalankan migration `AddTenantSettings20261028000000` sebelum menjalankan backend
baru, kemudian deploy frontend. Migration menambahkan website dan warna tanpa
mengubah data lama; rollback menghapus kedua kolom tambahan. Cadangkan nilainya
sebelum downgrade. Tidak ada environment variable baru.

## Autentikasi dan akses API

Endpoint aplikasi menggunakan access JWT pada header
`Authorization: Bearer <token>`. Login juga mengirim refresh token melalui
cookie `HttpOnly` dengan path `/api/v1/auth`. Client browser harus mengaktifkan
credentials untuk request login, refresh, dan logout.

- `POST /api/v1/auth/login` menerima email dan password.
- `POST /api/v1/auth/refresh` merotasi refresh token.
- `POST /api/v1/auth/logout` mencabut session saat ini.
- `POST /api/v1/auth/logout-all` mencabut semua session user.
- `GET /api/v1/auth/me` mengembalikan principal aktif.
- `PATCH /api/v1/auth/password` mengganti password dan mencabut semua session.

OWNER mengelola akun; OWNER dan ADMIN mengelola data tutor, parent, student,
serta relasi parent–student. TUTOR hanya membaca profilnya sendiri. PARENT hanya
membaca profil dan student dengan relasi akses aktif. Endpoint billing belum
tersedia sampai domain invoice diimplementasikan.

Semua query domain menggunakan tenant dari JWT. `tenantId` dari payload client
tidak diterima, dan data tenant lain diperlakukan sebagai tidak ditemukan.

## Quality checks

```bash
npm run lint
npm run test
npm run test:e2e
npm run build
npm run migration:show
```

`test:e2e` memerlukan MySQL dan hak untuk membuat/menghapus database. Test
membuat database disposable berawalan `growdu_e2e_`, menjalankan migration dan
skenario API, lalu menghapusnya pada teardown. Database pada `DB_NAME` tidak
diubah oleh suite E2E.

### Integrasi pegawai

Halaman `/staff` menggunakan resource operator milik bimbel:
`GET /api/v1/tenants/:tenantId/operators` untuk daftar (pencarian, status,
dan pagination) serta `POST /api/v1/tenants/:tenantId/operators` untuk pembuatan.
Hanya owner bimbel terkait yang boleh mengakses endpoint ini.

Body pembuatan berisi `name` (2–150 karakter), `phoneNumber` (6–20 karakter),
`email` (maksimal 150 karakter), `password` (5–128 karakter), serta `address`
opsional (maksimal 1000 karakter). Akun login dan profil operator dibuat dalam
satu transaksi. Password hanya disimpan sebagai hash dan tidak dikembalikan.

Jalankan `npm run migration:run` untuk menerapkan migration
`20261024000000-AddOperatorAddress` sebelum memakai form pegawai. Kolom alamat
bersifat nullable sehingga data lama tetap valid. Rollback migration menghapus
kolom alamat beserta isinya.

Pembuatan akun menerima `menuPermissions` opsional berupa array ID menu unik:
`dashboard`, `students`, `tutors`, `study-groups`, `schedule`, `rooms`,
`invoices`, `payroll`, `reports`, `announcements`, dan `settings`.
Jika tidak dikirim, akses operasional lama tetap berlaku. Array kosong `[]`
berarti akun dapat login tanpa akses menu operasional. Pilihan akses dan akun
disimpan dalam transaksi yang sama.

Owner dapat mengganti seluruh akses melalui
`PUT /api/v1/tenants/:tenantId/operators/:id/menu-permissions` dengan body
`{ "menuPermissions": ["students", "schedule"] }`. Endpoint memverifikasi
kepemilikan bimbel dan keanggotaan pegawai; pegawai tidak dapat mengubah izin
sendiri. Perubahan berlaku pada request API berikutnya, termasuk sesi yang masih
aktif. Response pegawai dan `/auth/me` menyertakan `menuPermissions`; navigasi
pegawai memperbarui izin setiap 30 detik. Menu Pengaturan tidak memberikan akses
ke pengelolaan user atau pegawai yang tetap khusus owner.

Modal ubah pegawai mengirim data akun dan `menuPermissions` melalui
`PATCH /api/v1/tenants/:tenantId/operators/:id`. Keduanya disimpan dalam satu
transaksi; jika email bentrok, seluruh perubahan dibatalkan. Jika
`menuPermissions` tidak dikirim, akses sebelumnya tetap dipertahankan.

Jalankan `npm run migration:run` untuk menerapkan
`20261027100000-AddOperatorMenuPermissions` sebelum memakai fitur hak akses.
Kolom JSON nullable mempertahankan akses akun lama. Rollback menghapus kolom
beserta pengaturan aksesnya.

### Pengumuman

Terapkan migration `20261027200000-CreateAnnouncements` melalui
`npm run migration:run` sebelum membuka `/announcements`. Rollback migration
menghapus tabel beserta data pengumumannya.

`GET/POST /api/v1/announcements` dan `GET/PATCH/DELETE
/api/v1/announcements/:id` tersedia untuk owner serta operator dengan permission
`announcements`. Owner wajib memilih bimbel melalui header `X-Tenant-Id`.
Daftar menerima `search` (judul), `targetRole`, `page`, dan `limit`.

Body create berisi `title` (1–150 karakter), `content` (teks biasa, 1–10.000
karakter), `targetRole` (`all`, `admin`, `tutor`, atau `parent`), serta
`startsAt`/`endsAt` opsional. Timestamp harus berupa ISO 8601 dengan zona waktu,
contohnya `2026-10-27T08:00:00+07:00`. API menormalisasi jadwal menjadi string
UTC kanonis; kolom `char(24)` menjaga jadwal tidak berubah mengikuti zona waktu
driver MySQL. Form dan tampilan frontend menggunakan WIB.

PATCH mempertahankan field yang tidak dikirim; `null` mengosongkan tanggal.
Tanpa tanggal mulai statusnya Draft. Pengumuman menjadi Terjadwal sebelum
tanggal mulai, Aktif mulai tanggal tersebut, dan Berakhir tepat saat tanggal
akhir. Tanggal akhir opsional dan harus lebih besar daripada tanggal mulai.
Status dihitung saat request tanpa cron.

`GET /api/v1/announcements/active` mengembalikan pagination pengumuman aktif
untuk role dan tenant pengguna, termasuk target `all`, diurutkan dari waktu
mulai terbaru. Admin berarti owner/operator; `parent` berarti Siswa/Wali.
Endpoint ini tidak memerlukan permission pengelolaan. Tampilan penerima saat
ini tersedia di dashboard admin/tentor; tampilan wali ditunda.

Untuk memverifikasi migration naik/turun/naik, foreign key, dan constraint
tanggal pada database sementara yang otomatis dihapus:

```bash
node --loader ts-node/esm scripts/verify-announcements-migration.mjs
```

### Perbandingan metrik dashboard

Terapkan `20261029000000-CreateMetricStatusHistory` dengan
`npm run migration:run` sebelum memakai perbandingan bulanan. Akun migration
memerlukan privilege MySQL `TRIGGER`. Migration membuat tabel histori serta
trigger pada siswa dan tentor untuk mencatat pembuatan, perubahan status,
perpindahan bimbel, dan penghapusan dalam transaksi yang sama dengan data asal.
Perubahan profil tanpa perubahan status tidak menambah histori.

`GET /api/v1/students/summary` dan `GET /api/v1/tutors/summary` menyertakan
`previousMonthActive`: jumlah aktif tepat sebelum awal bulan berjalan dalam WIB.
Endpoint tentor mengikuti permission `tutors`; endpoint siswa mengikuti
permission `students`. Semua hasil dibatasi pada bimbel yang dipilih.
Siswa/tentor yang berubah status beberapa kali dihitung berdasarkan status
terakhir sebelum batas bulan tersebut.

Status awal data lama dicatat saat migration, bukan direkonstruksi ke masa lalu.
`previousMonthActive` bernilai `null` hingga histori mencakup akhir bulan lalu;
UI menampilkan “Data bulan lalu belum tersedia”. Rollback menghapus trigger dan
histori, mempertahankan data siswa/tentor; riwayat yang dihapus tidak dapat
dipulihkan dengan menjalankan migration kembali.

Ringkasan kelompok menyertakan `previousMonthTotal`, dihitung dari tanggal
pendaftaran sebelum awal bulan berjalan. Perbandingan Presensi Hari Ini memakai
jumlah sesi dengan presensi tersimpan pada tanggal yang sama bulan lalu; jika
tanggal itu tidak ada, digunakan hari terakhir bulan tersebut. Metrik keuangan
dan laporan yang belum terintegrasi belum menyediakan pembanding bulanan.

Verifikasi migration naik/turun/naik dengan database sementara:

```bash
node --loader ts-node/esm scripts/verify-metric-history-migration.mjs
```
## Impor siswa dari Excel

Owner dan Operator dengan akses menu **Siswa** dapat mengimpor profil siswa
di bimbel yang mereka kelola. Gunakan `GET /api/v1/students/import/template`
untuk mengunduh template `.xlsx`. Isi sheet **Data Siswa** dengan 1–500 siswa
dan simpan file hingga 1 MiB. Kode internal siswa dibuat otomatis saat penyimpanan.

Kirim file sebagai field multipart `file` ke `POST /api/v1/students/import/preview`
untuk mendapatkan hasil pemeriksaan dengan nomor baris Excel. Setelah diperiksa,
kirim file yang sama ke `POST /api/v1/students/import`. Backend memvalidasi ulang
dan menyimpan seluruh file dalam satu transaksi. Profil dianggap duplikat jika
nama, jenis kelamin, sekolah, kelas, alamat, dan nomor HP sama di file atau di
bimbel tujuan.

## Impor orang tua dari Excel

Owner dan Operator dengan akses menu **Siswa** dapat mengunduh
`template-orang-tua.xlsx` dari `GET /api/v1/parents/import/template`.
Isi 1–500 profil pada sheet **Data Orang Tua** dengan Nama Lengkap, Nomor HP
sebagai teks, dan Email Kontak. Status kosong berarti Aktif. Batas file 1 MiB.

Kirim file sebagai field multipart `file` ke `POST /api/v1/parents/import/preview`
untuk memeriksa data sebelum menyimpan. Kirim file yang sama ke
`POST /api/v1/parents/import` untuk menyimpan seluruh baris dalam satu transaksi.
Respons pemeriksaan mencantumkan nomor baris dan kolom Excel yang perlu
diperbaiki. Profil dengan nama, nomor HP, dan email kontak yang sama dianggap
duplikat dalam file atau di bimbel tujuan. Kelola hubungan dengan siswa dan akun
portal dari formulir orang tua.

## Invoice SPP

Panduan setup, aturan pembayaran, default jatuh tempo tanggal 1/tenggang 0 hari,
API, dan penyimpanan bukti privat tersedia di [docs/invoices.md](docs/invoices.md).

## Penggajian Tentor

Panduan siklus gaji, tarif per sesi, generate otomatis, pembayaran/pembatalan,
slip PDF, dan aktivasi migration tersedia di [docs/payroll.md](docs/payroll.md).
Verifikasi migration pada database sementara: `npm run migration:verify:payroll`.

## Laporan Perkembangan Belajar

Menu `/reports` (owner/operator dengan permission `reports`) dan `/tutor/reports`
menyediakan laporan bulanan per kelompok, dengan kontribusi masing-masing tentor.
Draft dapat disimpan sebelum lengkap. Penerbitan memerlukan evaluasi wajib dan
daftar siswa di setiap sesi yang tidak dibatalkan pada bulan itu. Tentor dapat
menerbitkan laporan miliknya meski presensi belum tercatat. Owner/operator
memerlukan presensi lengkap saat menerbitkan laporan.
Kelompok berstatus Terbit sebagian sampai semua tentor yang ditugaskan selesai.

Pengaturan Laporan menentukan tanggal pembuatan draft otomatis (1–31, default 1)
dan status aktif per bimbel. Mulai pukul 00.00 WIB pada tanggal tersebut, backend
membuat draft **bulan sebelumnya**; misalnya 1 Oktober membuat laporan September.
Tanggal yang tidak tersedia memakai hari terakhir bulan. Pemeriksaan berjalan
saat startup dan setiap menit, dikendalikan secara global oleh
`LEARNING_REPORT_AUTOMATION_ENABLED=true`. Tidak diperlukan cron eksternal.

Aktivasi pertama/ulang dimulai dari jadwal bulan aktivasi: jika sudah jatuh tempo,
draft dibuat pada pemeriksaan berikutnya. Masa nonaktif tidak menjadi backlog;
downtime saat aktif dipulihkan bertahap (maksimal 24 bulan per transaksi).
Mengubah tanggal mempertahankan jadwal aktif yang tertinggal. Otomatisasi dan
aksi Buat draft periode hanya menambahkan kontribusi yang belum tersedia;
draft yang sudah diisi, versi terbit, dan revisi tidak ditimpa. Isi evaluasi
diisi tentor, tanpa AI maupun penerbitan/email otomatis.

Owner/operator membuka revisi dengan alasan. Isi dan presensi saat terbit
disimpan sebagai snapshot; versi tersebut tetap tampil sampai revisi terbit.
PDF kelompok ditujukan untuk internal. PDF per siswa hanya memuat evaluasi yang
mencakup siswa itu, presensinya, dan catatan khusus miliknya. Draft tidak diekspor.

REST API berada di `/api/v1/learning-reports`; kontrak lengkap tersedia di Swagger.
Jalankan `npm run migration:run` sebelum backend baru dinyalakan. Verifikasi
migration naik/turun/naik pada database sementara:
`npm run migration:verify:learning-reports`.

## Notifikasi tentor

Pengingat H-1 jam, inbox tentor, Web Push, konfigurasi dan verifikasi tersedia di
[docs/notifications.md](docs/notifications.md). Fitur default nonaktif.
