# Invoice SPP

Invoice SPP tersedia untuk owner dan operator dengan izin menu `invoices`. Semua
akses dibatasi tenant, termasuk PDF dan bukti pembayaran.

Orang tua mengakses invoice anak melalui [Portal orang tua](parent-portal.md).
Pengiriman bukti tidak langsung melunasi invoice. Owner atau operator dengan
izin `invoices` memeriksa bukti, menyetujui pelunasan, atau menolak dengan alasan
melalui **Detail Invoice → Verifikasi Pembayaran**. Tombol tersebut membuka
modal yang menampilkan informasi pembayaran, bagian **Bukti Pembayaran**, serta
tombol **Setujui Pembayaran** dan **Tolak Pembayaran**. Gambar bukti dimuat otomatis
di dalam modal yang sama; penolakan memerlukan alasan sebelum dikirim.
Verifikasi dilakukan melalui detail invoice terkait. Ketika bukti sedang
diverifikasi, aksi pembayaran pada daftar invoice membuka modal verifikasi
di detail invoice tersebut.

Status alur pembayaran pada daftar dan detail admin/orang tua:
**Belum Bayar → Sedang Diverifikasi → Lunas / Ditolak**. Bukti yang ditolak dapat
dikirim ulang sehingga kembali **Sedang Diverifikasi**. Invoice tanpa bukti aktif
yang belum lunas menjadi **Terlambat** setelah jatuh tempo WIB. Selama bukti
pending atau ditolak, status utama tetap **Sedang Diverifikasi** atau **Ditolak**;
detail admin tetap menjelaskan tunggakan jika jatuh tempo sudah lewat. Pengajuan
tidak menghentikan perhitungan tunggakan atau membuka blokir SPP.

## Pengaturan awal

1. Jalankan `npm run migration:show`, lalu tinjau dan jalankan
   `npm run migration:run`. Migration baru tidak menerbitkan invoice dan tidak
   mengubah status efektif siswa yang sudah ada.
2. Owner mengatur rekening pada Invoice SPP → Pengaturan → Rekening Pembayaran
   SPP, atau pada Pengaturan → Data Bimbel. Gunakan tombol Simpan Rekening untuk
   menyimpan rekening secara terpisah dari jatuh tempo. Operator dapat melihat
   rekening pada modal invoice, tetapi hanya Owner yang dapat mengubahnya.
   Pembayaran tunai tersedia meski rekening belum diatur.
3. Owner mengisi **Tarif SPP bulanan (Rp)** pada bagian **SPP** saat tambah atau
   ubah siswa. Tarif disimpan dalam transaksi yang sama dengan data siswa dan
   orang tua. Tarif juga bisa diatur dari kartu SPP pada detail siswa.
   Penagihan otomatis pertama dimulai bulan berikutnya. Tarif kosong
   menghentikan invoice baru, tanpa menghapus tunggakan. Perubahan tarif hanya
   berlaku pada invoice yang belum diterbitkan.
4. Gunakan Generate Invoice jika tagihan bulan berjalan perlu diterbitkan manual.
   Pilih **Semua siswa aktif** untuk generate massal atau **Siswa tertentu** untuk
   satu siswa. Cari nama/NIS, pilih siswa, lalu konfirmasi. Tombol **Generate
   Invoice Siswa** pada detail siswa langsung memilih siswa tersebut.
   Tanggal jatuh tempo default adalah tanggal terkonfigurasi atau hari ini,
   mana yang lebih akhir. Periksa hasil siswa yang belum memiliki tarif.

Default jatuh tempo **tanggal 1**, tenggang **0 hari**, menggunakan
**Asia/Jakarta**. Invoice masih bisa dibayar sepanjang tanggal 1; invoice
terlambat dan siswa diblokir mulai tanggal 2. Jika tanggal yang dikonfigurasi
tidak ada dalam suatu bulan, gunakan tanggal terakhir bulan tersebut.

## Otomasi dan status siswa

Backend memeriksa tagihan saat startup dan setiap menit. Job merekonsiliasi
tunggakan sebelum menerbitkan invoice. Perubahan status akibat waktu berlaku pada
pemeriksaan berikutnya, biasanya dalam satu menit selama backend berjalan.
Restart melengkapi invoice bulan berjalan yang memenuhi syarat, tanpa membuat
tagihan untuk bulan lampau. Job dapat dijalankan beberapa instance: unique
constraint dan penguncian transaksi siswa mencegah invoice ganda.

Status efektif siswa adalah aktif jika `administrativeStatus=active` dan
`billingBlocked=false`. Pembayaran semua tunggakan melewati tenggang menghapus
blokir SPP, tetapi tidak membatalkan penonaktifan administratif. Perubahan status
melalui endpoint siswa juga tidak dapat melewati blokir SPP.

Siswa nonaktif tidak menerima invoice baru. Setelah aktif kembali, penagihan
otomatis dilanjutkan bulan berikutnya; bulan jeda tidak ditagih. Penempatan baru
menggunakan status efektif, sedangkan jadwal dan presensi lama tetap tersimpan.

## Transaksi

- Satu invoice per tenant, siswa, dan bulan. Tarif per siswa tidak dikalikan
  jumlah kelompok belajar.
- Generate per siswa hanya memproses siswa terpilih dari tenant aktif. Siswa
  harus aktif dan tarifnya sudah diatur; target tidak valid ditolak dan tidak
  pernah dialihkan menjadi generate massal. Invoice bulan yang sudah tersedia
  dilewati. Generate per siswa tidak merekonsiliasi status siswa lain.
- Invoice menyimpan snapshot identitas, wali, kelompok, rekening, tarif,
  jatuh tempo, dan tenggang. Perubahan master berlaku pada invoice berikutnya.
  Khusus rekening kosong pada invoice belum lunas, detail admin/orang tua dan PDF
  memakai rekening bimbel terbaru. Rekening yang sudah tersimpan dan invoice lunas
  tidak berubah. Rekening pengganti disimpan pada invoice saat bukti transfer
  diajukan atau pembayaran transfer dicatat, dalam transaksi yang sama, agar
  tujuan transfer tetap konsisten selama verifikasi dan setelah pelunasan.
- Status publik: `paid`, `unpaid`, `overdue`. `overdue` dihitung dari tanggal WIB.
  Field tambahan `paymentStatus` menyajikan alur UI: `unpaid`, `verifying`, `paid`,
  `rejected`, `overdue`, berdasarkan pelunasan dan pengajuan bukti terbaru.
  Filter `paymentStatus` tersedia pada daftar admin dan orang tua, diterapkan
  sebelum pagination. Filter `status` lama tetap tersedia untuk status tagihan.
  Ringkasan UI memakai `paymentStatusCounts` agar setiap invoice dihitung tepat
  satu kali di antara lima status tersebut. Angka finansial lama tetap menghitung
  seluruh invoice belum lunas, termasuk bukti pending atau ditolak.
  Ringkasan memisahkan belum bayar dan terlambat; pending adalah jumlah keduanya.
  Ringkasan mengikuti pencarian/periode/kelompok/siswa dan mengabaikan filter status.
- Rincian terdiri dari tepat satu `tuition`, ditambah `charge` dan/atau `discount`.
  Nominal item positif, quantity 1–120, total akhir harus positif. Potongan
  dikurangkan oleh backend. Rincian invoice lunas terkunci.
- Pelunasan menutup seluruh total. Tanggal pembayaran wajib menyertakan zona
  waktu dan tidak boleh di masa depan atau sebelum tanggal terbit.
- Pembayaran memerlukan UUID `requestId` dan `version` invoice. Retry dengan
  request dan payload identik tidak menggandakan pembayaran. Payload berbeda
  dengan requestId sama, versi lama, atau invoice yang sudah lunas menghasilkan 409.
- Pembatalan pencatatan memerlukan versi terbaru dan alasan. Record pembayaran
  serta buktinya dipertahankan; status siswa dihitung ulang. Tidak ada refund.

## API

Kontrak lengkap tersedia pada Swagger, tag **Invoices**. Prefix default `/api/v1`:

| Endpoint                                           | Kegunaan                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /invoices`                                    | List: page, limit, search, period YYYY-MM, status, groupId, studentId                 |
| `GET /invoices/summary`                            | Total nominal dan jumlah per status                                                   |
| `GET /invoices/options`                            | Pilihan filter kelompok dari tenant                                                   |
| `GET /invoices/student-options`                    | Pilihan siswa aktif: pagination dan pencarian nama/NIS; memakai izin menu invoices    |
| `GET/PATCH /invoices/settings`                     | dueDay (1–31), graceDays (0–90)                                                       |
| `GET/PATCH /invoices/students/:id/billing-profile` | monthlyFee (1–1 miliar rupiah atau null), nextInvoicePeriod                           |
| `POST /invoices/generations`                       | Generate bulan berjalan, dueDate opsional; studentId opsional untuk satu siswa        |
| `GET /invoices/:id`                                | Detail, item, pembayaran, dan audit                                                   |
| `GET /invoices/:id/payment-submissions`            | Riwayat bukti invoice terkait; pagination dan filter status pengajuan                 |
| `PATCH /invoices/:id/items`                        | version dan array items                                                               |
| `POST /invoices/:id/payments`                      | JSON atau multipart; requestId, version, paidAt, method, reference?, note?, file?     |
| `POST /invoices/:id/payments/:paymentId/reversals` | version dan reason                                                                    |
| `GET /invoices/:id/payments/:paymentId/proof`      | Gambar privat, wajib autentikasi                                                      |
| `GET /invoices/:id/pdf`                            | Download PDF                                                                          |
| `GET/PATCH /tenants/me/invoice-payment-account`    | Owner: rekening tujuan invoice baru dan pengganti rekening kosong invoice belum lunas |

`method` bernilai `cash` atau `bank_transfer`. Transfer hanya tersedia jika
invoice memiliki rekening tersimpan atau rekening pengganti dari pengaturan bimbel.
Bukti opsional: satu file JPG/PNG, maksimal 5 MB.

Endpoint owner `POST /students/registrations` dan
`PATCH /students/:id/registration` menerima `monthlyFee` opsional, bilangan bulat
1–1 miliar rupiah atau `null`. Pada tambah siswa, field yang tidak dikirim berarti
tarif belum diatur. Pada ubah siswa, field yang tidak dikirim mempertahankan tarif
lama; `null` mengosongkan tarif dan periode penagihan berikutnya. Kegagalan
validasi/konflik data membatalkan seluruh transaksi. Endpoint siswa umum tidak
memberikan akses ke tarif SPP.

## Penyimpanan dan operasi

Di aplikasi, tombol **Unduh PDF** membuka preview invoice pada tab baru. Gunakan
tombol unduh atau cetak pada penampil PDF browser bila diperlukan.

PDF invoice memakai layout A4: identitas lembaga di kiri dan judul di kanan kop.
Nomor, tanggal, dan jatuh tempo tersusun horizontal dalam tiga kolom di bawah kop,
dengan label tebal di atas nilainya. Berikutnya penerima, tabel rincian, ringkasan tagihan, catatan/rekening,
dan ruang tanda tangan administrasi. Identitas serta rekening berasal dari
snapshot invoice, dengan pengganti rekening kosong untuk invoice belum lunas
seperti aturan di atas. Pembayaran yang dibatalkan tidak mengurangi sisa tagihan;
invoice lunas menampilkan sisa Rp 0. Potongan ditampilkan sebagai nominal negatif.
Tabel panjang berlanjut ke halaman berikutnya dengan header tabel berulang.
Alamat lembaga yang terlalu panjang untuk header ditampilkan penuh di bawahnya.
Logo terbaru dari pengaturan bimbel ditampilkan di kiri nama lembaga pada kop.
Logo PNG/JPEG dari upload lokal atau URL publik dapat digunakan (maksimal 5 MB,
waktu pengambilan URL maksimal 5 detik). Jika logo belum diatur/tidak tersedia,
atau gambar tidak dapat diproses, PDF tetap diterbitkan dengan nama lembaga.
Gambar dibatasi 4 megapiksel untuk pemrosesan. Ruang tanda tangan memakai nama
lembaga dan label Administrasi karena data belum menyimpan nama penandatangan.
Warna aksen dan latar header tabel mengikuti warna tema bimbel terbaru pada
pengaturan, termasuk saat mengunduh ulang invoice lama. Warna teks disesuaikan
agar tetap terbaca di atas kertas putih dan latar tabel yang terang.

`INVOICE_AUTOMATION_ENABLED=true` mengaktifkan job. Unit/E2E test tidak menjalankan
job berkala; pengujian memanggil service dengan clock terkontrol.

`INVOICE_PROOF_STORAGE_PATH=storage/invoice-proofs` harus berada di luar
`uploads/` publik. Persist dan backup direktori ini bersama database. Setiap
instance backend perlu mengakses penyimpanan bukti yang sama jika aplikasi
dijalankan dengan beberapa instance. Endpoint tidak mengekspos path penyimpanan.

Rollback migration ditolak jika riwayat invoice sudah ada, untuk mencegah
hilangnya catatan pembayaran. Rollback sebelum fitur digunakan menghapus tabel
baru dan mengembalikan status administratif siswa. Setelah digunakan, lakukan
backup dan rencana pemulihan tersendiri.

Tidak termasuk: cicilan, prorata, saldo lebih, payment gateway, portal orang tua,
refund, atau pengiriman WhatsApp/email otomatis.
