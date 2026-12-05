# Pengingat dan notifikasi tentor

Pengingat memakai sesi konkret `class_sessions`, bukan proyeksi mingguan
`/schedules`. Setiap menit dan setelah startup, backend membuat inbox untuk sesi
scheduled yang dimulai dalam satu jam berikutnya (Asia/Jakarta). Pengingat yang
terlewat akibat downtime atau jadwal mendadak dibuat selama sesi belum dimulai.
Satu akun menerima satu item per occurrence, penugasan, dan waktu mulai, walaupun
memiliki beberapa perangkat. Regenerasi ID sesi tidak menggandakan item.

## Konfigurasi

```dotenv
NOTIFICATIONS_ENABLED=false
PUSH_NOTIFICATIONS_ENABLED=false
PUSH_VAPID_PUBLIC_KEY=
PUSH_VAPID_PRIVATE_KEY=
PUSH_VAPID_SUBJECT=
```

`NOTIFICATIONS_ENABLED` mengendalikan pembuatan pengingat dan proses otomatis.
Daftar yang telah tersimpan tetap dapat dibaca saat flag dimatikan.
`PUSH_NOTIFICATIONS_ENABLED` mengendalikan kanal push dan mensyaratkan flag inbox
aktif. Inbox tetap dibuat tanpa subscription dan tanpa izin browser ketika kanal
push nonaktif. Kedua flag default false dan otomatisasi tidak dimulai pada test.

Buat pasangan VAPID sekali dari direktori backend:

```bash
npx web-push generate-vapid-keys --json
```

Simpan public/private key pada secret environment deployment, jangan commit output
perintah. Gunakan subject kontak nyata seperti `mailto:admin@example.com`.
Startup memvalidasi pasangan kunci saat push aktif. Public key disediakan melalui
API, sehingga tidak ada secret atau konfigurasi VAPID pada `VITE_*`.
Pertahankan pasangan kunci antar-rilis; menggantinya mengharuskan pengguna
menonaktifkan dan mengaktifkan ulang subscription perangkat.

Backend memerlukan koneksi keluar HTTPS ke endpoint layanan push browser.
Koneksi menggunakan DNS yang diperiksa ketika socket dibuat; IP privat dan
redirect tidak diizinkan. Endpoint, keys, dan payload tidak dicatat pada log.
Origin frontend harus HTTPS tepercaya atau localhost. Perubahan origin memerlukan
aktivasi perangkat ulang. Pada iOS/iPadOS 16.4+, buka PWA dari Home Screen.

## API dan interaksi

Seluruh endpoint memakai prefix `/api/v1/notifications` dan JWT tentor aktif.
Ownership diturunkan dari user dan tenant terautentikasi, bukan input pengguna.

| Metode/path | Perilaku |
| --- | --- |
| GET `/` | Pagination `page`, `limit`, filter `unreadOnly=true/false`; response `{ data, meta }`. |
| GET `/unread-count` | `{ count }` untuk akun saat ini. |
| GET `/:id` | Snapshot notifikasi dan `targetUrl` ke tanggal/ID sesi terbaru atau null jika penugasan tidak tersedia. |
| PATCH `/:id/read` | 204; idempoten, mempertahankan waktu pembacaan pertama. |
| PATCH `/read-all` | 204; membaca notifikasi yang ada saat operasi. |
| GET `/push/config` | `{ enabled, pushEnabled, publicKey }`. |
| PUT `/push/subscriptions` | Body browser `PushSubscription.toJSON()`; response `{ id }`; idempoten per endpoint. |
| DELETE `/push/subscriptions/:id` | 204; menonaktifkan perangkat milik akun. |
| POST `/push/subscriptions/:id/test` | 204 jika diterima provider; satu kali/menit per subscription, dengan rate limit tambahan per IP. |

Frontend membuka daftar melalui ikon lonceng beranda dan mengatur push di Profil.
Membuka daftar tidak otomatis membaca seluruh item. Status dibaca berlaku per
akun, terpisah dari preferensi dan keberhasilan push. Pesan percobaan tidak
menghasilkan riwayat kelas. Klik push membuka ID notifikasi dan menandainya dibaca
sebelum menuju jadwal; login tetap wajib.

## Pengiriman, pemulihan, dan retensi

Notifikasi serta pengiriman awal disimpan dalam transaksi. Unique event key
memakai tenant, jenis, series/occurrence, penugasan, penerima, dan waktu mulai;
delivery unik per notifikasi/subscription. Perangkat yang baru aktif ketika kelas
masih dalam rentang satu jam memperoleh delivery pada tick berikutnya.

Update atomik MySQL dengan row lock memberi claim eksklusif untuk lima pengiriman
paralel, lease dua menit, dan pemeriksaan ulang status sesi, penugasan, akun,
tenant, subscription, serta sesi login sebelum request. Kandidat sesi dibaca dalam batch 100 dengan keyset pagination. Setiap tick
mengirim maksimal 100 delivery; sisa pengiriman dilanjutkan tick berikutnya.
Request push dibatasi sepuluh detik. Kegagalan jaringan, 429, dan 5xx dicoba ulang
dengan jeda satu lalu lima menit, maksimal tiga percobaan dan sebelum kelas mulai.
404/410 menonaktifkan subscription. Error permanen ditandai failed.

TTL dibatasi sampai kelas mulai. Provider acceptance tidak membuktikan pesan
sudah terlihat atau dibaca; koneksi, izin, dan pengaturan OS memengaruhinya.
Pengiriman bersifat at-least-once: crash setelah provider menerima pesan namun
sebelum hasil tersimpan dapat menyebabkan retry. Tag notifikasi yang sama
mengurangi duplikasi tampilan; inbox tetap satu item. Push yang sudah diterima
provider tidak bisa ditarik kembali ketika jadwal kemudian diubah/dibatalkan.

Logout, logout-all, kedaluwarsa sesi, dan deaktivasi akun menghentikan pengiriman
baru. Subscription browser dibersihkan pada logout dan tidak diwariskan ke akun
lain. Riwayat disimpan 90 hari; pengingat dengan waktu mulai di masa depan tidak
ikut dibersihkan. Penghapusan inbox menghapus catatan delivery terkait.

Log `notification_delivery` memuat ID notifikasi/delivery, nomor percobaan dan
status HTTP; `notification_automation_failed`/`notification_delivery_failed`
menandai kegagalan proses tanpa mengekspor detail internal.

## Penerapan dan verifikasi

1. Backup database, periksa `npm run migration:show`, jalankan migration melalui
   akun migrator sebelum backend/frontend baru diterapkan. `synchronize` tetap false.
2. Deploy backend dan frontend dengan kedua flag false, pertahankan VAPID antar-rilis.
3. Aktifkan `NOTIFICATIONS_ENABLED=true`; periksa inbox dari jadwal uji.
4. Isi VAPID dan aktifkan push, perbarui PWA lama melalui kartu Profil, aktifkan
   perangkat, lalu gunakan notifikasi percobaan.
5. Periksa kelas H-1, jadwal mendadak, pembatalan, dua perangkat, dan logout.

Rollback operasional: matikan kedua flag dan gunakan build sebelumnya bila
diperlukan. Migration down menghapus seluruh data inbox dan subscription: hanya
gunakan setelah backup dan persetujuan kehilangan riwayat, bukan untuk mematikan
fitur sementara.

Quality gates: backend lint/test/build, `npm run test:e2e`, frontend
typecheck/lint/build. `npm run migration:verify:notifications` membuat database
sementara tersendiri untuk run–revert–run tanpa menyentuh data aplikasi. Kredensial
verifikasi memerlukan izin CREATE/DROP database; jangan gunakan akun production.

## Hasil verifikasi implementasi

- Backend: lint, build, import ESM production, 280 unit test, dan run terakhir
  seluruh 117 E2E berhasil. Lima E2E khusus notifikasi mencakup isolasi akun,
  deduplikasi, beberapa perangkat, perubahan jadwal, lease, retry, serta pencabutan sesi.
- Migration run–revert–run berhasil pada database sementara. `migration:show`
  mengonfirmasi migration baru masih pending pada database aplikasi; data aplikasi
  tidak dimigrasikan sebagai bagian dari pengujian.
- Frontend: typecheck/lint/build berhasil. Chrome headless dengan API fixture
  memverifikasi badge, daftar/pagination, baca satu/semua, penyorotan jadwal,
  viewport 320/390/768/1280, error/retry, worker, simulasi push yang terlihat,
  tidak adanya cache API, dan tujuan login setelah sesi berakhir.
- Beberapa run E2E gabungan sempat gagal secara intermiten pada tes auth/payroll;
  pengujian terpisah dan run gabungan terakhir berhasil. Pantau konsistensinya di CI.
- Audit npm tidak melaporkan advisory pada dependency baru Web Push/Workbox.
  Advisory lain pada repository masih ada (35 backend dan 17 frontend); tidak ada
  upgrade dependency umum dalam perubahan ini.
- Pengiriman melalui provider production dan perangkat Android/iPhone fisik
  belum diuji. Build frontend tetap memberi peringatan bundle besar yang sudah
  ada; pemeriksaan bundle/performa terpisah tidak termasuk fitur ini.
