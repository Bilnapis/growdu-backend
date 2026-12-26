# Portal orang tua

Akun `parent` masuk ke `/parent/dashboard` setelah login. Portal menyediakan
jadwal, invoice SPP, dan laporan perkembangan belajar seluruh anak pada bimbel
akun tersebut. Pembuatan akun serta pengelolaan relasi anak memakai mekanisme
pendaftaran dan pengelolaan siswa yang sudah tersedia. Saat Owner membuat akun
atau memperbarui kata sandi dari pengelolaan orang tua, kata sandi portal harus
berisi 5–128 karakter.

## Akses data

Setiap request memeriksa profil orang tua aktif, tenant akun, dan relasi
`student_parents.access_status=active`. Wali utama maupun wali tambahan memiliki
akses yang sama. Anak nonaktif tetap dapat dilihat selama relasinya aktif, agar
tunggakan dan riwayat belajarnya tetap dapat diakses. Pencabutan relasi menutup
akses request berikutnya, termasuk PDF dan bukti pembayaran.

`GET /parents/me/students` tetap hanya memuat anak aktif secara default.
Portal memakai `?includeInactive=true`. Endpoint jadwal, invoice, dan laporan
memakai cakupan semua anak dengan relasi aktif, termasuk yang nonaktif.

Seluruh endpoint berikut berada di bawah prefix API yang dikonfigurasi
(default `/api/v1`). Kontrak DTO, query pagination, dan response tersedia pada
Swagger, tag **Parent portal**.

| Data              | Endpoint                                                               |
| ----------------- | ---------------------------------------------------------------------- |
| Jadwal            | `GET /parents/me/sessions`, `GET /parents/me/sessions/:id`             |
| Invoice           | `GET /parents/me/invoices`, `GET /parents/me/invoices/:id`             |
| PDF invoice       | `GET /parents/me/invoices/:id/pdf`                                     |
| Pengajuan bukti   | `POST /parents/me/invoices/:id/payment-submissions`                    |
| Riwayat pengajuan | `GET /parents/me/invoices/:id/payment-submissions`                     |
| Bukti privat      | `GET /parents/me/invoices/:id/payment-submissions/:submissionId/proof` |
| Daftar laporan    | `GET /parents/me/reports?period=YYYY-MM`                               |
| Detail laporan    | `GET /parents/me/students/:studentId/reports/:groupId?period=YYYY-MM`  |
| PDF laporan       | Tambahkan `/pdf` pada path detail laporan, sebelum query periode       |

Collection menggunakan `page`, `limit`, serta filter `studentId`. Jadwal juga
mendukung `from`/`to` (tanggal WIB), invoice mendukung `period` dan `status`.
Invoice secara default mencakup seluruh periode dan mendahulukan yang belum
lunas. UI menyediakan filter anak dan menyimpan filter dalam URL.

Jadwal mengikuti sesi bertanggal, termasuk perubahan dan pembatalan. Data
presensi hanya mencakup anak yang memiliki akses. Detail jadwal menampilkan
materi (`topic`) dan catatan sesi pertemuan (`tutorNote`) yang diisi tentor,
termasuk nilai kosong bila belum diisi. Catatan individual pada roster siswa
tidak dikirimkan. Laporan menggunakan snapshot revisi yang diterbitkan, hanya
menyertakan presensi dan catatan individual anak terkait. Draft revisi tetap
tersembunyi. Publikasi satu tentor langsung terlihat dengan label terbit sebagian
jika kontribusi tentor lain belum tersedia. PDF invoice orang tua tidak memuat
kontak wali lain atau identitas staf pencatat.

## Bukti transfer dan verifikasi

Jalankan migration `CreateParentPaymentSubmissions20261206000000` sebelum
menjalankan backend baru. Migration membuat tabel pengajuan dan index lookup
anak pada roster sesi; tidak menerbitkan invoice atau mengubah pembayaran lama.
Untuk rollback, hentikan penggunaan fitur, cadangkan riwayat pengajuan, lalu
revert migration. Revert menghapus tabel pengajuan dan index tersebut; record
pelunasan pada `invoice_payments` tetap tersimpan.

Pengajuan menggunakan multipart dengan field `file`, `requestId` (UUID v4),
dan `version` invoice. Form hanya meminta bukti JPG/PNG maksimal 5 MB.
Backend mencatat `paidAt` dari waktu server saat bukti dikirim. Field lama
`paidAt`, `reference`, dan `note` tetap diterima sebagai opsional untuk
kompatibilitas client lama, tetapi tidak dipakai untuk waktu atau isi pengajuan
baru; referensi dan catatan disimpan sebagai `null`. Penyimpanan menggunakan
`INVOICE_PROOF_STORAGE_PATH` yang sudah tersedia dan harus di luar public
uploads. Bukti hanya dikirim melalui endpoint terautentikasi.

Nominal diambil dari total invoice oleh backend. Rekening tujuan harus tersedia
di snapshot invoice atau dari rekening bimbel terbaru bila invoice belum lunas
belum memiliki rekening. Bukti tidak dapat dikirim sebelum invoice terbit.
Retry identik dengan `requestId` sama mengembalikan pengajuan dan waktu pencatatan
yang sama. Payload berbeda dengan kunci sama menghasilkan `409`.

Hanya satu pengajuan pending per invoice, termasuk ketika dua wali mengirim
bersamaan. Constraint database dan penguncian siswa → invoice menjaga aturan
tersebut. Transaksi memakai `READ COMMITTED` agar retry setelah menunggu lock
melihat pengajuan yang baru committed, dan rekonsiliasi tunggakan melihat
pelunasan invoice lain yang sudah committed.

| Status pengajuan | Arti                                                                    |
| ---------------- | ----------------------------------------------------------------------- |
| `pending`        | Menunggu pemeriksaan; invoice belum menjadi lunas                       |
| `approved`       | Pelunasan penuh dicatat dalam transaksi persetujuan                     |
| `rejected`       | Ditolak dengan alasan; pengajuan baru diperbolehkan                     |
| `cancelled`      | Ditutup otomatis karena rincian invoice berubah atau pelunasan langsung |

Owner dan operator dengan izin menu `invoices` melakukan pemeriksaan di
**Invoice SPP → Detail Invoice → Verifikasi Pembayaran**. Cocokkan bukti dengan mutasi rekening.
API pemeriksaan:

- `GET /invoices/payment-submissions` (filter `status`, `studentId`, pagination).
- `GET /invoices/:id/payment-submissions/:submissionId/proof`.
- `POST /invoices/:id/payment-submissions/:submissionId/approvals`.
- `POST /invoices/:id/payment-submissions/:submissionId/rejections` dengan
  `{ "reason": "Transfer belum masuk" }`.

Persetujuan menggunakan use case pelunasan yang sama dengan pencatatan admin.
Pengajuan, payment, audit, invoice, dan status siswa diperbarui secara atomic.
Persetujuan berulang tidak menggandakan payment. Bukti dan hasil pemeriksaan
sebelumnya tetap tersimpan. Pengajuan pending belum menghentikan keterlambatan
atau membuka blokir SPP. Pelunasan tidak membatalkan penonaktifan administratif.

Portal tidak mencakup cicilan atau payment gateway. Status pembayaran
diperbarui saat halaman dimuat ulang atau kembali difokuskan.

Portal menyediakan kotak masuk dan Web Push untuk pengingat kelas, pengingat
SPP, dan penerbitan laporan. Lihat [aturan notifikasi dan konfigurasi](notifications.md).
