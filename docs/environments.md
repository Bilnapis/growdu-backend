# Environment VPS GrowDu

| Lingkungan | Domain | IP VPS | Akun SSH | Environment |
| --- | --- | --- | --- | --- |
| Test | `growdu.my.id` | `139.190.107.136` | `abillionaire` | `.env.test` |
| Production | `growdu.id` | `103.196.154.207` | `growdu` | `.env.production` |

File environment berada di `~/GrowDu/growdu-backend/` pada masing-masing VPS.
Keduanya memakai `compose.production.yaml` dan `NODE_ENV=production` agar HTTPS,
cookie Secure, serta pembatasan origin tetap berlaku pada server publik.

## Instalasi yang sudah berjalan

`.env.test` dan `.env.production` menyimpan domain, tag image, dan secret khusus
VPS masing-masing. `.env.docker` menjadi symlink ke file lingkungan pada VPS
tersebut agar perintah deployment lama tetap membaca konfigurasi yang sama.
Tidak ada file environment production yang disalin ke VPS test atau sebaliknya.

Compose project tetap `growdu-production` pada kedua VPS untuk mempertahankan
container, network, dan volume yang sudah ada. Nama yang sama pada dua host
tidak membagi database maupun volume. Jangan mengganti nama project pada
instalasi aktif tanpa merencanakan pemindahan volume.

Database, upload, dokumen privat, sertifikat, password MySQL, dan secret JWT
berdiri sendiri di setiap VPS. Nama database boleh sama karena server MySQL-nya
berbeda. Pertahankan secret dan `DB_NAME` instalasi aktif; mengedit environment
saja tidak mengubah password maupun schema database yang sudah terinisialisasi.

## Menjalankan perintah

Jalankan dari direktori backend **pada VPS yang sesuai**.

Test:

```bash
docker compose --env-file .env.test -f compose.production.yaml config --quiet
docker compose --env-file .env.test -f compose.production.yaml ps
docker compose --env-file .env.test -f compose.production.yaml logs --tail 80 backend
```

Production:

```bash
docker compose --env-file .env.production -f compose.production.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml ps
docker compose --env-file .env.production -f compose.production.yaml logs --tail 80 backend
```

Pada prosedur [deploy Docker](deploy-docker.md) dan [update VPS](update-vps.md),
gunakan `--env-file` lingkungan yang sesuai pada perintah Compose. Backup dan
migrasi dilakukan pada VPS yang sedang dirilis; jangan menyalin data test ke
production sebagai bagian dari update rutin. Jangan memakai `down -v` atau
prune volume.

## Instalasi baru dan rilis frontend

Template aman tersedia di `.env.test.example` dan `.env.production.example`.
Salin hanya template yang sesuai pada VPS baru, isi email ACME aktif, tag image
rilis, serta secret acak yang berbeda. Simpan file aktual dengan permission
`600`; file aktual diabaikan Git dan dikecualikan dari Docker build context.
Template tidak menggantikan environment instalasi aktif.

`APP_DOMAIN` menentukan `PUBLIC_BASE_URL`, `FRONTEND_ORIGINS`, dan build argument
`VITE_API_BASE_URL`. Frontend test harus dibangun dengan
`https://growdu.my.id/api/v1`, sedangkan frontend production dengan
`https://growdu.id/api/v1`. Gunakan tag image yang berbeda; mengubah environment
container tidak mengganti URL API yang sudah tertanam dalam bundle frontend.

## Akun platform admin

Panel `/admin` memakai akun pada tabel `platform_admins` di database lingkungan
masing-masing. Email boleh sama, tetapi akun, hash password, dan session terpisah.
Akun owner/operator maupun kredensial AdminJS bukan akun platform admin.

Buat akun dengan command `node dist/commands/provision-platform-admin.js`
mengikuti bagian akun awal pada [deploy-docker.md](deploy-docker.md). Variabel
`PLATFORM_ADMIN_EMAIL` dan `PLATFORM_ADMIN_PASSWORD` hanya diberikan ketika
provisioning. Jangan menyimpan password admin di template, dokumentasi, Git,
variabel frontend, atau environment container aplikasi yang berjalan terus.

Sesudah provisioning, periksa login melalui domain yang sesuai, akses endpoint
platform admin dengan session tersebut, lalu logout. Password disimpan sebagai
hash Argon2id di database, bukan sebagai teks asli.
