# Panduan update GrowDu di VPS

Panduan operasional setelah pemisahan environment pada **5 Desember 2026**.
Gunakan untuk memperbarui instalasi Docker test atau production yang sudah
berjalan. Untuk instalasi pertama, lihat [deploy-docker.md](./deploy-docker.md).
Penjelasan pemisahan konfigurasi tersedia di [environments.md](./environments.md).

**Alur utama:** ambil Git terbaru → build image di Mac → kirim ke VPS →
verifikasi checksum → backup konfigurasi → ganti container → verifikasi aplikasi.

## 1. Setup yang digunakan

| Item                 | Test server                   | Production                    |
| -------------------- | ----------------------------- | ----------------------------- |
| Domain               | `growdu.my.id`                | `growdu.id`                   |
| IP publik / SSH      | `139.190.107.136`             | `103.196.154.207`             |
| Akun SSH             | `abillionaire`                | `growdu`                      |
| SSH key di Mac       | `~/Projects/abillionaire.pem` | `~/Projects/growdu.pem`       |
| Workspace VPS        | `/home/abillionaire/GrowDu`   | `/home/growdu/GrowDu`         |
| Environment utama    | `.env.test`                   | `.env.production`             |
| Alias `.env.docker`  | Menunjuk ke `.env.test`       | Menunjuk ke `.env.production` |
| Panel platform admin | `https://growdu.my.id/admin`  | `https://growdu.id/admin`     |
| API                  | `https://growdu.my.id/api/v1` | `https://growdu.id/api/v1`    |
| Kapasitas RAM        | Sekitar 1 GB                  | Sekitar 4 GB                  |

Workspace Mac tetap `~/Projects/GrowDu`, dengan dua repository Git terpisah.
Compose file adalah `growdu-backend/compose.production.yaml`, platform image
`linux/amd64`, dan backup disimpan di `~/growdu-release-backups/` pada VPS tujuan.

Kedua VPS mempertahankan Compose project **`growdu-production`** agar tetap
memakai volume yang sudah ada. Nama project dan database yang sama pada dua VPS
tidak membagi data. Jangan menambahkan `-p growdu-test` pada instalasi aktif.
Keduanya memakai `NODE_ENV=production` untuk keamanan runtime server publik.

Database, uploads, dokumen privat, sertifikat, dan secret terpisah. Email platform
admin adalah `admin@email.com` pada kedua lingkungan, dengan password berbeda
sesuai pengaturan masing-masing. Password tidak dicantumkan dalam dokumentasi.
Mengubah `PLATFORM_ADMIN_PASSWORD` di file env tidak mengganti password akun yang
sudah tersimpan di database.

Uji rilis di test terlebih dahulu. Catat commit yang lulus, kemudian gunakan
**commit yang sama** untuk production. Frontend tetap dibangun ulang untuk domain
production; jangan memakai image frontend test karena URL API tertanam saat build.

### Mengapa build di Mac?

Build paralel di VPS test pernah membuat server tidak responsif dan memutus SSH.
Build dilakukan di Docker Desktop Mac; VPS hanya memuat dan menjalankan image.
Mac memakai ARM64, sehingga selalu gunakan `--platform linux/amd64`.

### Bedakan terminal Mac dan VPS

- Mac: prompt seperti `noreinovasi@… Projects %`.
- VPS test: prompt seperti `abillionaire@Abillionaire:~$`.
- VPS production: prompt seperti `growdu@GrowDu:~$`.
- Bar hijau di bawah terminal menandakan sesi **tmux**.

Jalankan `scp` pengiriman image dari **Mac**, bukan dari dalam SSH VPS.
Buka tab Mac kedua dengan **Cmd+T** jika tab pertama sedang dipakai untuk SSH.
Jangan menyalin file env aktual, private key, atau password ke Git maupun ke VPS
lingkungan lain. File env aktual tetap di VPS, dengan permission `600`.

## 2. Pilih jenis update

| Perubahan                                            | Prosedur                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Hanya frontend; API backend tetap kompatibel         | Ikuti bagian 3–9. Tidak perlu migrasi atau restart backend/MySQL.                                           |
| Backend, API, atau database ikut berubah             | Baca bagian 10 dahulu. Jangan menjalankan prosedur frontend saja untuk rilis yang membutuhkan backend baru. |
| MySQL, Compose, volume, network, atau secret berubah | Tinjau sebagai perubahan konfigurasi/infrastruktur terpisah. Prosedur frontend rutin tidak mencakupnya.     |

Sebelum rilis, pastikan source sudah di-commit dan di-push. Gunakan tag image
baru; jangan menimpa tag image rilis lama.

## 3. Periksa VPS dan buka tmux — terminal VPS

Dari **Mac**, pilih satu VPS. Test:

```bash
ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 \
  -i "$HOME/Projects/abillionaire.pem" \
  abillionaire@139.190.107.136
```

Production:

```bash
ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 \
  -i "$HOME/Projects/growdu.pem" \
  growdu@103.196.154.207
```

Di **VPS**, periksa kondisi awal:

```bash
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
free -h
swapon --show
df -h /
for GROWDU_REPOSITORY in "$HOME/GrowDu/growdu-backend" "$HOME/GrowDu/growdu-frontend"; do
  if git -C "$GROWDU_REPOSITORY" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git -C "$GROWDU_REPOSITORY" status --short --branch
    git -C "$GROWDU_REPOSITORY" diff --stat
  fi
done
```

Ketiga container utama harus sehat. Jika ada perubahan lokal selain penyesuaian
Caddy yang sudah dipahami, selesaikan review/perbedaannya sebelum melanjutkan.
Jangan menjalankan `git reset --hard` atau menghapus file lokal untuk memaksa update.

Masuk ke tmux:

```bash
tmux new-session -A -s growdu-update
```

- Lepas dari tmux: **Ctrl+B**, lepaskan, lalu **D**.
- Lihat sesi: `tmux ls`.
- Sambung kembali: `tmux attach -t growdu-update`.
- Jika berada di tmux dengan nama lain, gunakan sesi yang sudah ada.
- Jika `tmux` tidak tersedia, siapkan tmux terlebih dahulu sebelum tahap pergantian container.

Biarkan tab VPS ini terbuka. Tahap berikut dijalankan di **tab Mac yang berbeda**.

### Pilih konfigurasi di dalam tmux VPS

Jalankan blok berikut **sesudah masuk tmux**, lalu ulangi jika membuka shell VPS
baru. Variabel dan fungsi ini dipakai lagi pada bagian 7, 9, 10, dan 12.

```bash
set -eu
set -o pipefail
case "$(id -un)" in
  abillionaire)
    GROWDU_ENVIRONMENT=test
    GROWDU_ENV_FILE=.env.test
    GROWDU_PUBLIC_HOST=growdu.my.id
    ;;
  growdu)
    GROWDU_ENVIRONMENT=production
    GROWDU_ENV_FILE=.env.production
    GROWDU_PUBLIC_HOST=growdu.id
    ;;
  *) printf 'Akun SSH tidak dikenal; periksa VPS tujuan.\n'; exit 1 ;;
esac
GROWDU_BACKEND_DIR="$HOME/GrowDu/growdu-backend"
export GROWDU_ENVIRONMENT GROWDU_ENV_FILE GROWDU_PUBLIC_HOST GROWDU_BACKEND_DIR
unset APP_DOMAIN GROWDU_IMAGE_TAG COMPOSE_PROJECT_NAME
cd "$GROWDU_BACKEND_DIR"
test -s "$GROWDU_ENV_FILE"
test "$(readlink .env.docker)" = "$GROWDU_ENV_FILE"
test "$(sed -n 's/^APP_DOMAIN=//p' "$GROWDU_ENV_FILE")" = "$GROWDU_PUBLIC_HOST"
dc() {
  docker compose --env-file "$GROWDU_BACKEND_DIR/$GROWDU_ENV_FILE" \
    -f "$GROWDU_BACKEND_DIR/compose.production.yaml" "$@"
}
dc config --quiet
printf 'Tujuan: %s | Domain: %s | Env: %s\n' \
  "$GROWDU_ENVIRONMENT" "$GROWDU_PUBLIC_HOST" "$GROWDU_ENV_FILE"
dc ps
```

Blok berhenti jika pemeriksaan gagal. Jika domain atau alias berbeda, selesaikan
perbedaan konfigurasi terlebih dahulu. Edit file utama
`.env.test` atau `.env.production` secara langsung. `sed -i .env.docker` dapat
mengganti symlink menjadi file biasa sehingga alias tidak lagi mengikuti file utama.
Production memakai file rilis tanpa checkout Git; prosedur berikut tidak
membutuhkan Git di VPS. Commit dicatat di manifest rilis dari Mac.

## 4. Siapkan source dan folder rilis — terminal Mac

Buka Docker Desktop dan tunggu engine berjalan:

```bash
open -a /Applications/Docker.app
docker version
```

Output `docker version` harus memiliki bagian **Client** dan **Server**.

Jalankan blok berikut di **satu tab Mac yang sama**. Variabelnya digunakan lagi
pada langkah 5 dan 6. `set -e` menghentikan rangkaian jika suatu perintah gagal.
Jika ada error, tangani errornya sebelum melanjutkan.

```bash
set -eu
set -o pipefail
umask 077

GROWDU_WORKSPACE="$HOME/Projects/GrowDu"
GROWDU_ENVIRONMENT=test # Ubah menjadi production untuk rilis production.
case "$GROWDU_ENVIRONMENT" in
  test)
    GROWDU_SSH_KEY="$HOME/Projects/abillionaire.pem"
    GROWDU_SSH_TARGET=abillionaire@139.190.107.136
    GROWDU_PUBLIC_HOST=growdu.my.id
    GROWDU_ENV_FILE=.env.test
    ;;
  production)
    GROWDU_SSH_KEY="$HOME/Projects/growdu.pem"
    GROWDU_SSH_TARGET=growdu@103.196.154.207
    GROWDU_PUBLIC_HOST=growdu.id
    GROWDU_ENV_FILE=.env.production
    ;;
  *) printf 'Environment harus test atau production.\n'; exit 1 ;;
esac
GROWDU_RELEASE_TAG="$GROWDU_ENVIRONMENT-$(date -u +%Y%m%dT%H%M%SZ)"
GROWDU_RELEASE_DIR="$HOME/growdu-releases/$GROWDU_RELEASE_TAG"
GROWDU_BUILD_CONTEXT=$(mktemp -d /tmp/growdu-frontend-build.XXXXXX)

sshvps() {
  ssh -o BatchMode=yes -o ConnectTimeout=15 \
    -o ServerAliveInterval=30 -o StrictHostKeyChecking=yes \
    -i "$GROWDU_SSH_KEY" "$GROWDU_SSH_TARGET" "$@"
}

cd "$GROWDU_WORKSPACE/growdu-frontend"
test -z "$(git status --porcelain)"
git fetch origin
# Isi ref yang ditinjau; untuk production gunakan commit yang sudah lulus di test.
GROWDU_FRONTEND_REF=GANTI_DENGAN_COMMIT_FRONTEND
git switch --detach "$GROWDU_FRONTEND_REF"
GROWDU_FRONTEND_COMMIT=$(git rev-parse HEAD)

sshvps "cd GrowDu/growdu-backend && test -s '$GROWDU_ENV_FILE' && \
  grep -qx 'APP_DOMAIN=$GROWDU_PUBLIC_HOST' '$GROWDU_ENV_FILE'"

git archive HEAD | tar -x -C "$GROWDU_BUILD_CONTEXT"
sshvps 'docker exec growdu-production-frontend-1 cat /etc/caddy/Caddyfile' \
  > "$GROWDU_BUILD_CONTEXT/docker/Caddyfile"

mkdir -p "$GROWDU_RELEASE_DIR"
printf '%s\n' "$GROWDU_RELEASE_TAG" > "$GROWDU_RELEASE_DIR/release-tag.txt"
printf '%s\n' "$GROWDU_ENVIRONMENT" > "$GROWDU_RELEASE_DIR/environment.txt"
printf '%s\n' "$GROWDU_PUBLIC_HOST" > "$GROWDU_RELEASE_DIR/public-host.txt"
printf '%s\n' "$GROWDU_FRONTEND_COMMIT" > "$GROWDU_RELEASE_DIR/frontend-commit.txt"
shasum -a 256 "$GROWDU_BUILD_CONTEXT/docker/Caddyfile" \
  | awk '{print $1}' > "$GROWDU_RELEASE_DIR/caddy-sha256.txt"
printf 'Tag rilis: %s\nFolder rilis Mac: %s\n' \
  "$GROWDU_RELEASE_TAG" "$GROWDU_RELEASE_DIR"
```

Catat tag rilis yang dicetak. **Jangan membuat tag baru lagi saat meneruskan
rilis yang sama**, termasuk setelah SSH terputus.

Jika pemeriksaan working tree gagal, commit/simpan perubahan lokal terlebih dahulu.
Jika commit belum tersedia, periksa hasil fetch dan ref yang dipilih; jangan
melakukan force/reset. Untuk perubahan Caddyfile, gabungkan konfigurasi terbaru
dengan konfigurasi HTTPS VPS secara manual dan tinjau sebelum build.

### Konfigurasi HTTPS yang harus dipertahankan

Kedua lingkungan memakai sertifikat domain otomatis Caddy. URL IP lama tidak
dipakai untuk login atau request API. Blok di atas mengambil Caddyfile dari
**container frontend aktif pada VPS tujuan** ke folder build sementara.
Cara ini juga berlaku pada VPS production yang tidak menyimpan source frontend.

Jalur frontend rutin mempertahankan konfigurasi Caddy aktif. Jika commit baru
mengubah `docker/Caddyfile`, tinjau dan siapkan rilis konfigurasi sesuai bagian 10;
jangan menganggap perubahan file tersebut ikut diterapkan oleh blok rutin ini.

Periksa bahwa `GROWDU_PUBLIC_HOST` sama dengan `APP_DOMAIN` di environment VPS.
Jika host berubah, sesuaikan konfigurasi backend/Caddy dan build ulang frontend;
`VITE_API_BASE_URL` masuk ke bundle saat build.

## 5. Build dan kemas image — terminal Mac

Tambahkan quality gate pada **Dockerfile salinan sementara**:

```bash
python3 - "$GROWDU_BUILD_CONTEXT/Dockerfile" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
assert 'RUN npm ci\n' in source, 'Dockerfile berubah; tinjau langkah build.'
assert '    && npm run build' in source, 'Dockerfile berubah; tinjau quality gate.'
source = source.replace('RUN npm ci\n', 'RUN npm ci --include=dev --include=optional\n', 1)
source = source.replace('    && npm run build', '    && npm run typecheck && npm run lint && npm run build', 1)
path.write_text(source)
PY

docker buildx build --platform linux/amd64 --load --progress=plain \
  --build-arg "VITE_API_BASE_URL=https://$GROWDU_PUBLIC_HOST/api/v1" \
  --tag "growdu-frontend:$GROWDU_RELEASE_TAG" "$GROWDU_BUILD_CONTEXT"

docker run --rm --platform linux/amd64 --network none \
  --env "APP_DOMAIN=$GROWDU_PUBLIC_HOST" \
  --env ACME_EMAIL=build-check@example.com \
  --entrypoint caddy "growdu-frontend:$GROWDU_RELEASE_TAG" \
  validate --config /etc/caddy/Caddyfile --adapter caddyfile

docker image inspect --platform linux/amd64 \
  --format '{{.RepoTags}} {{.Os}}/{{.Architecture}}' \
  "growdu-frontend:$GROWDU_RELEASE_TAG"

cd "$GROWDU_RELEASE_DIR"
docker image save --platform linux/amd64 "growdu-frontend:$GROWDU_RELEASE_TAG" \
  | gzip -1 > images.tar.gz
gzip -t images.tar.gz
shasum -a 256 images.tar.gz release-tag.txt environment.txt public-host.txt *-commit.txt \
  caddy-sha256.txt > SHA256SUMS
ls -lh images.tar.gz
```

Hasil yang diharapkan: typecheck/lint/build selesai, `Valid configuration`,
platform `linux/amd64`, dan arsip dapat dibaca. Validasi Caddy ini tidak menguji
penerbitan sertifikat publik atau koneksi backend.

`npm warn` tidak selalu berarti build gagal. Tunggu exit status/perintah
berikutnya. Jika muncul `ERROR`, jangan mengirim image sebagai rilis siap pakai.
Jika optional native binding tidak ditemukan, periksa/reinstall dependency dari
lockfile yang sama; jangan menghapus lockfile atau menjalankan upgrade massal.

## 6. Kirim image — terminal Mac

Masih pada tab Mac yang memiliki variabel langkah 4:

```bash
sshvps "umask 077
mkdir -p growdu-release-inbox/$GROWDU_RELEASE_TAG"

scp -o ServerAliveInterval=30 -i "$GROWDU_SSH_KEY" \
  "$GROWDU_RELEASE_DIR/images.tar.gz" \
  "$GROWDU_RELEASE_DIR/release-tag.txt" \
  "$GROWDU_RELEASE_DIR/environment.txt" \
  "$GROWDU_RELEASE_DIR/public-host.txt" \
  "$GROWDU_RELEASE_DIR/"*-commit.txt \
  "$GROWDU_RELEASE_DIR/caddy-sha256.txt" \
  "$GROWDU_RELEASE_DIR/SHA256SUMS" \
  "$GROWDU_SSH_TARGET:growdu-release-inbox/$GROWDU_RELEASE_TAG/"
```

Tunggu semua file selesai ditransfer. Transfer ini tidak membutuhkan tmux di Mac.
File checksum memakai nama relatif agar dapat diperiksa langsung dari folder inbox VPS.

## 7. Update frontend — terminal VPS dalam tmux

Kembali ke tmux VPS yang sesuai dan pastikan profil bagian 3 sudah dijalankan.
Ganti **satu placeholder tag** di bawah dengan tag dari langkah 4. Jangan
menyalin tag contoh rilis lama atau tag dari lingkungan lain.

Tahap pemuatan image masih membiarkan aplikasi berjalan. Pergantian
container frontend menimbulkan jeda singkat pada UI dan proxy API. Proses backend
dan MySQL tidak dihentikan; tidak ada migrasi database pada jalur ini.

```bash
(
set -eu
set -o pipefail
umask 077
unset GROWDU_IMAGE_TAG

: "${GROWDU_ENVIRONMENT:?Jalankan profil VPS bagian 3}"
: "${GROWDU_ENV_FILE:?Jalankan profil VPS bagian 3}"
: "${GROWDU_PUBLIC_HOST:?Jalankan profil VPS bagian 3}"
: "${GROWDU_BACKEND_DIR:?Jalankan profil VPS bagian 3}"
GROWDU_RELEASE_TAG=GANTI_DENGAN_TAG_DARI_MAC
GROWDU_INBOX="$HOME/growdu-release-inbox/$GROWDU_RELEASE_TAG"
GROWDU_BACKUP_DIR="$HOME/growdu-release-backups/$GROWDU_RELEASE_TAG/pre-update-$(date -u +%Y%m%dT%H%M%SZ)"

cd "$GROWDU_INBOX"
sha256sum -c SHA256SUMS
test "$(cat release-tag.txt)" = "$GROWDU_RELEASE_TAG"
test "$(cat environment.txt)" = "$GROWDU_ENVIRONMENT"
test "$(cat public-host.txt)" = "$GROWDU_PUBLIC_HOST"
GROWDU_FRONTEND_COMMIT=$(cat frontend-commit.txt)
test "$(docker exec growdu-production-frontend-1 sha256sum /etc/caddy/Caddyfile | awk '{print $1}')" = "$(cat caddy-sha256.txt)"
test "$(readlink "$GROWDU_BACKEND_DIR/.env.docker")" = "$GROWDU_ENV_FILE"
test "$(sed -n 's/^APP_DOMAIN=//p' "$GROWDU_BACKEND_DIR/$GROWDU_ENV_FILE")" = "$GROWDU_PUBLIC_HOST"
GROWDU_OLD_TAG=$(sed -n 's/^GROWDU_IMAGE_TAG=//p' "$GROWDU_BACKEND_DIR/$GROWDU_ENV_FILE")
test "$(docker inspect growdu-production-frontend-1 --format '{{.Config.Image}}')" = "growdu-frontend:$GROWDU_OLD_TAG"

mkdir -p "$GROWDU_BACKUP_DIR"
cp "$GROWDU_BACKEND_DIR/$GROWDU_ENV_FILE" "$GROWDU_BACKUP_DIR/backend.env"
cp "$GROWDU_BACKEND_DIR/compose.production.yaml" "$GROWDU_BACKUP_DIR/compose.production.yaml"
cp environment.txt public-host.txt "$GROWDU_BACKUP_DIR/"
docker exec growdu-production-frontend-1 cat /etc/caddy/Caddyfile > "$GROWDU_BACKUP_DIR/Caddyfile"
docker inspect --format '{{.Name}} {{.Config.Image}} {{.Image}}' \
  growdu-production-frontend-1 growdu-production-backend-1 growdu-production-mysql-1 \
  > "$GROWDU_BACKUP_DIR/running-images.txt"
docker inspect --format '{{.Image}}' growdu-production-frontend-1 > "$GROWDU_BACKUP_DIR/frontend-image-id.txt"
docker inspect --format '{{.Config.Image}}' growdu-production-frontend-1 > "$GROWDU_BACKUP_DIR/frontend-image-ref.txt"
printf 'Backup konfigurasi: %s\n' "$GROWDU_BACKUP_DIR"

docker image load --input "$GROWDU_INBOX/images.tar.gz"
test "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "growdu-frontend:$GROWDU_RELEASE_TAG")" = linux/amd64

cd "$GROWDU_BACKEND_DIR"
dc() {
  docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml "$@"
}

# Compose memakai satu tag bersama. Beri alias pada image lama, tanpa rebuild/restart.
docker image tag "$(docker inspect growdu-production-backend-1 --format '{{.Image}}')" "growdu-backend:$GROWDU_RELEASE_TAG"
docker image tag "$(docker inspect growdu-production-mysql-1 --format '{{.Image}}')" "growdu-mysql:$GROWDU_RELEASE_TAG"

sed -i "s/^GROWDU_IMAGE_TAG=.*/GROWDU_IMAGE_TAG=$GROWDU_RELEASE_TAG/" "$GROWDU_ENV_FILE"
chmod 600 "$GROWDU_ENV_FILE"
grep -qx "GROWDU_IMAGE_TAG=$GROWDU_RELEASE_TAG" "$GROWDU_ENV_FILE"
dc config --quiet
dc config --images | grep -Fx "growdu-frontend:$GROWDU_RELEASE_TAG"

if ! dc up -d --no-build --no-deps --wait --wait-timeout 180 frontend; then
  cp "$GROWDU_BACKUP_DIR/backend.env" "$GROWDU_ENV_FILE"
  docker image tag "$(cat "$GROWDU_BACKUP_DIR/frontend-image-id.txt")" "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
  dc config --images | grep -Fx "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
  dc up -d --no-build --no-deps --wait --wait-timeout 180 frontend
  printf 'Update gagal; frontend telah kembali ke image sebelumnya.\n'
  exit 1
fi

dc ps
curl --fail-with-body --connect-timeout 10 --max-time 30 \
  "https://$GROWDU_PUBLIC_HOST/api/v1"
printf '\nRilis aktif: %s\nBackup: %s\n' "$GROWDU_RELEASE_TAG" "$GROWDU_BACKUP_DIR"
)
```

`--no-deps` membatasi pergantian pada frontend. Backend/MySQL dapat tetap
menampilkan **nama tag lama** di `docker ps`; itu sesuai prosedur ini.
Alias image baru menunjuk isi image yang sama agar konfigurasi tag bersama tetap lengkap.

Manifest `environment.txt` dan `public-host.txt` mencegah paket test diterapkan
ke production atau sebaliknya. Source Git VPS tidak diganti pada alur ini;
commit sumber image tercatat di manifest dalam folder inbox rilis.

Jika checksum, perbandingan Caddyfile, tujuan rilis, konfigurasi, atau perintah lain gagal,
berhenti dan periksa penyebabnya. Jangan mengulang seluruh blok secara membabi buta.
Jika kegagalan terjadi sesudah perubahan file env utama tetapi sebelum pergantian
container berhasil, gunakan backup yang dicetak untuk memulihkan konfigurasi.

## 8. Verifikasi akhir

Di **Mac**, uji akses publik dengan verifikasi sertifikat tetap aktif:

```bash
curl --fail-with-body --connect-timeout 10 --max-time 30 "https://$GROWDU_PUBLIC_HOST/login"
curl --fail-with-body --connect-timeout 10 --max-time 30 "https://$GROWDU_PUBLIC_HOST/api/v1"
```

Respons API yang diharapkan:

```json
{ "service": "growdu-backend", "status": "ok" }
```

Di browser buka `/login` dan `/admin` pada domain yang sedang dirilis,
lalu **Cmd+Shift+R** di Mac. Jika aplikasi masih lama, coba tab privat terlebih dahulu.
Periksa login menggunakan akun sendiri, tampilan desktop, dan alur mobile
**Lanjut → form login → chevron kembali**. Refresh pada route langsung harus
tetap membuka aplikasi. Periksa juga halaman/fitur yang diubah dalam rilis.

Container `healthy` dan endpoint status `ok` adalah pemeriksaan proses HTTP;
keduanya belum membuktikan seluruh alur autentikasi/transaksi berjalan.
Jangan gunakan `curl -k` untuk menyatakan HTTPS berhasil.

Catat tag, commit, lokasi backup, waktu deployment, dan hasil verifikasi.

Periksa hal berikut sebelum mempromosikan rilis test ke production:

- Login owner dan platform admin berhasil dengan akun lingkungan yang sesuai.
- Request API memakai domain yang sama dengan halaman, tanpa IP lama/localhost.
- Logo bimbel dimuat dari domain lingkungan tersebut; URL absolut lama di database
  perlu diperbarui melalui pengaturan bimbel atau perbaikan data yang ditinjau.
- Refresh session dan logout berjalan; cookie menggunakan `HttpOnly` dan `Secure`.
- Password dan token lingkungan lain ditolak; akun yang memakai email sama tetap
  merupakan dua akun berbeda pada dua database.

Jangan mengirim password/token dalam command yang akan tersimpan di shell history,
screenshot, atau catatan rilis. Gunakan form login untuk pemeriksaan manual.

## 9. Rollback frontend setelah deployment

Jalur ini berlaku untuk update **frontend saja**, tanpa migrasi schema atau
perubahan backend yang membuat versi frontend lama tidak kompatibel.

Di **VPS dalam tmux**, isi path backup yang benar dari output langkah 7:

```bash
(
set -eu
unset GROWDU_IMAGE_TAG
: "${GROWDU_ENV_FILE:?Jalankan profil VPS bagian 3}"
GROWDU_BACKUP_DIR="$HOME/growdu-release-backups/GANTI_TAG/pre-update-GANTI_WAKTU"
cd "$GROWDU_BACKEND_DIR"
test "$(cat "$GROWDU_BACKUP_DIR/environment.txt")" = "$GROWDU_ENVIRONMENT"
test "$(cat "$GROWDU_BACKUP_DIR/public-host.txt")" = "$GROWDU_PUBLIC_HOST"
test -s "$GROWDU_BACKUP_DIR/backend.env"
docker image inspect "$(cat "$GROWDU_BACKUP_DIR/frontend-image-id.txt")" > /dev/null
docker image tag "$(cat "$GROWDU_BACKUP_DIR/frontend-image-id.txt")" "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
cp "$GROWDU_BACKUP_DIR/backend.env" "$GROWDU_ENV_FILE"
chmod 600 "$GROWDU_ENV_FILE"
test "$(readlink .env.docker)" = "$GROWDU_ENV_FILE"
docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml config --quiet
docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml config --images \
  | grep -Fx "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml \
  up -d --no-build --no-deps --wait --wait-timeout 180 frontend
docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml ps
curl --fail-with-body --connect-timeout 10 --max-time 30 "https://$GROWDU_PUBLIC_HOST/api/v1"
)
```

Rollback ini memulihkan tag ke **ID image frontend lama yang dicatat**, lalu
menjalankannya. Image dengan ID tersebut harus masih tersimpan. Ia tidak mengembalikan
HEAD Git VPS; catat bahwa source dan image aktif dapat berbeda setelah rollback.
Jika Compose ikut diubah pada rilis tersebut, tinjau dan pulihkan konfigurasi
Compose yang sesuai dari backup sebelum menjalankan rollback.
Jangan menghapus image rilis sebelumnya saat rilis baru belum diverifikasi.

## 10. Jika backend atau database ikut berubah

Ini jalur terpisah dari update frontend rutin. Jangan menjalankan bagian 7
terlebih dahulu jika frontend baru membutuhkan backend baru.

### Persiapan dan build di Mac

1. Tentukan commit backend dan frontend yang kompatibel; pastikan keduanya tersedia di remote.
2. Pada VPS yang memiliki checkout Git, periksa `git status` dan `git diff` kedua
   repo. Production saat ini memakai file rilis; tidak perlu clone atau Git pull
   untuk menjalankan image baru. Tinjau Compose, env, dan Caddy aktif pada kedua VPS.
3. Tinjau perubahan `package.json`, lockfile, `.env.example`, `.env.docker.example`,
   Compose, dan seluruh migration baru. Siapkan perubahan environment wajib sebelum restart.
4. Jalankan quality gate backend berikut di Mac/CI dengan dependency sesuai lockfile:

```bash
cd "$HOME/Projects/GrowDu/growdu-backend"
npm ci --include=dev --include=optional
npm run lint
npm run test
npm run build
```

Untuk perubahan API/database, jalankan E2E/integration yang relevan di database
pengujian terpisah. Jangan menggunakan credential/database production untuk test.

Pilih commit backend yang kompatibel dengan frontend. Untuk production, gunakan
pasangan commit yang telah lulus di test, bukan otomatis mengambil `origin/dev`
terbaru. Di repository backend Mac, gunakan `git fetch origin` dan
`git switch --detach GANTI_DENGAN_COMMIT_BACKEND` setelah memastikan working tree bersih.
Siapkan source backend dalam folder sementara dari commit yang telah ditinjau,
lalu build **di Mac**, menggunakan tag rilis yang sama dengan frontend pasangan:

```bash
GROWDU_BACKEND_CONTEXT=$(mktemp -d /tmp/growdu-backend-build.XXXXXX)
git archive HEAD | tar -x -C "$GROWDU_BACKEND_CONTEXT"
docker buildx build --platform linux/amd64 --load --progress=plain \
  --tag "growdu-backend:$GROWDU_RELEASE_TAG" "$GROWDU_BACKEND_CONTEXT"
```

`GROWDU_RELEASE_TAG` harus berasal dari rilis baru yang sedang disiapkan, bukan
tag aktif. Build frontend pasangan dengan konfigurasi Caddy yang ditinjau seperti
bagian 4–5. Ekspor **kedua image** dan buat ulang checksum, lalu transfer:

```bash
cd "$GROWDU_RELEASE_DIR"
docker image save --platform linux/amd64 \
  "growdu-backend:$GROWDU_RELEASE_TAG" "growdu-frontend:$GROWDU_RELEASE_TAG" \
  | gzip -1 > images.tar.gz
gzip -t images.tar.gz
git -C "$GROWDU_WORKSPACE/growdu-backend" rev-parse HEAD > backend-commit.txt
shasum -a 256 images.tar.gz release-tag.txt environment.txt public-host.txt \
  *-commit.txt caddy-sha256.txt > SHA256SUMS
```

Gunakan langkah 6 untuk mengirim arsip dan manifest baru; wildcard `*-commit.txt`
ikut mengirim kedua commit. Periksa `sha256sum -c SHA256SUMS` di VPS sebelum load.
Sertakan kedua commit serta konfigurasi rilis dalam catatan. Jangan memakai
checksum lama setelah mengganti arsip. Di VPS, periksa checksum serta kesesuaian
`environment.txt`/`public-host.txt` dengan profil bagian 3, backup konfigurasi,
lalu muat kedua image. Verifikasi platform `linux/amd64` keduanya dan simpan
manifest commit bersama backup. Beri alias tag baru pada image MySQL aktif; **jangan** mengganti image
backend baru dengan alias image backend lama seperti pada jalur frontend saja.

### Backup data sebelum migrasi — VPS

**Sebelum mengubah environment, Compose, atau source VPS**, simpan konfigurasi lama:

```bash
umask 077
: "${GROWDU_ENV_FILE:?Jalankan profil VPS bagian 3}"
GROWDU_CONFIG_BACKUP_DIR="$HOME/growdu-release-backups/pre-config-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$GROWDU_CONFIG_BACKUP_DIR"
cp "$GROWDU_BACKEND_DIR/$GROWDU_ENV_FILE" "$GROWDU_CONFIG_BACKUP_DIR/backend.env"
cp "$GROWDU_BACKEND_DIR/compose.production.yaml" "$GROWDU_CONFIG_BACKUP_DIR/compose.production.yaml"
printf '%s\n' "$GROWDU_ENVIRONMENT" > "$GROWDU_CONFIG_BACKUP_DIR/environment.txt"
printf '%s\n' "$GROWDU_PUBLIC_HOST" > "$GROWDU_CONFIG_BACKUP_DIR/public-host.txt"
docker inspect --format '{{.Name}} {{.Config.Image}} {{.Image}}' \
  growdu-production-frontend-1 growdu-production-backend-1 growdu-production-mysql-1 \
  > "$GROWDU_CONFIG_BACKUP_DIR/running-images.txt"
printf 'Backup konfigurasi lama: %s\n' "$GROWDU_CONFIG_BACKUP_DIR"
```

Catat path ini; backup data berikut membutuhkan **konfigurasi sebelum perubahan**.
Setelah backup tersebut selesai, siapkan kedua image serta tag baru di **VPS yang
sama**. Ganti placeholder tag dengan tag paket dari Mac, bukan tag aktif:

```bash
(
set -eu
set -o pipefail
: "${GROWDU_ENV_FILE:?Jalankan profil VPS bagian 3}"
GROWDU_RELEASE_TAG=GANTI_DENGAN_TAG_DARI_MAC
GROWDU_INBOX="$HOME/growdu-release-inbox/$GROWDU_RELEASE_TAG"
cd "$GROWDU_INBOX"
sha256sum -c SHA256SUMS
test "$(cat release-tag.txt)" = "$GROWDU_RELEASE_TAG"
test "$(cat environment.txt)" = "$GROWDU_ENVIRONMENT"
test "$(cat public-host.txt)" = "$GROWDU_PUBLIC_HOST"
test -s backend-commit.txt
test -s frontend-commit.txt
test "$(docker exec growdu-production-frontend-1 sha256sum /etc/caddy/Caddyfile | awk '{print $1}')" = "$(cat caddy-sha256.txt)"
cp release-tag.txt backend-commit.txt frontend-commit.txt SHA256SUMS "$GROWDU_CONFIG_BACKUP_DIR/"
docker image load --input images.tar.gz
for GROWDU_APPLICATION in backend frontend; do
  test "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "growdu-$GROWDU_APPLICATION:$GROWDU_RELEASE_TAG")" = linux/amd64
done
docker image tag "$(docker inspect growdu-production-mysql-1 --format '{{.Image}}')" "growdu-mysql:$GROWDU_RELEASE_TAG"
cd "$GROWDU_BACKEND_DIR"
test "$(readlink .env.docker)" = "$GROWDU_ENV_FILE"
test "$(sed -n 's/^APP_DOMAIN=//p' "$GROWDU_ENV_FILE")" = "$GROWDU_PUBLIC_HOST"
sed -i "s/^GROWDU_IMAGE_TAG=.*/GROWDU_IMAGE_TAG=$GROWDU_RELEASE_TAG/" "$GROWDU_ENV_FILE"
chmod 600 "$GROWDU_ENV_FILE"
grep -qx "GROWDU_IMAGE_TAG=$GROWDU_RELEASE_TAG" "$GROWDU_ENV_FILE"
dc config --quiet
)
```

Gunakan nama project yang sama agar named volume tetap sama. Pada perubahan
Compose/Caddy yang disengaja, tinjau dan terapkan konfigurasi baru sesudah backup;
pemeriksaan hash di atas ditujukan untuk rilis yang mempertahankan Caddy aktif.

Periksa prasyarat khusus migration sebelum downtime. Contoh pada rilis
`UseCalendarPayrollPeriods`: migration menolak payroll lama yang belum memakai
rentang satu bulan kalender sebelum tanggal bayar. **Jangan** mengubah tanggal
atau menghapus histori untuk melewati guard. Tinjau transisi datanya dahulu.

Setelah persiapan lengkap, di **VPS dalam tmux**:

```bash
(
set -eu
umask 077
cd "$GROWDU_BACKEND_DIR"
unset GROWDU_IMAGE_TAG
GROWDU_CONFIG_BACKUP_DIR="$HOME/growdu-release-backups/pre-config-GANTI_WAKTU"
test -s "$GROWDU_CONFIG_BACKUP_DIR/backend.env"
test "$(cat "$GROWDU_CONFIG_BACKUP_DIR/environment.txt")" = "$GROWDU_ENVIRONMENT"
test "$(cat "$GROWDU_CONFIG_BACKUP_DIR/public-host.txt")" = "$GROWDU_PUBLIC_HOST"
dc() { docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml "$@"; }
GROWDU_DATA_BACKUP="$HOME/growdu-release-backups/pre-migration-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$GROWDU_DATA_BACKUP"
cp "$GROWDU_CONFIG_BACKUP_DIR/backend.env" "$GROWDU_DATA_BACKUP/backend.env"
cp "$GROWDU_CONFIG_BACKUP_DIR/compose.production.yaml" "$GROWDU_DATA_BACKUP/compose.production.yaml"
cp "$GROWDU_CONFIG_BACKUP_DIR/environment.txt" "$GROWDU_CONFIG_BACKUP_DIR/public-host.txt" "$GROWDU_DATA_BACKUP/"
cp "$GROWDU_ENV_FILE" "$GROWDU_DATA_BACKUP/new-release.env"
cp compose.production.yaml "$GROWDU_DATA_BACKUP/new-release.compose.yaml"
printf 'Lokasi backup data: %s\n' "$GROWDU_DATA_BACKUP"

dc stop frontend backend
dc exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump --user=root --single-transaction --routines --triggers --events --no-tablespaces --set-gtid-purged=OFF "$MYSQL_DATABASE"' \
  > "$GROWDU_DATA_BACKUP/database.sql"
dc run --rm -T --no-deps backend tar -czf - -C /app uploads storage \
  > "$GROWDU_DATA_BACKUP/files.tar.gz"
dc run --rm -T --no-deps --entrypoint tar frontend -czf - -C / data config \
  > "$GROWDU_DATA_BACKUP/caddy.tar.gz"

test -s "$GROWDU_DATA_BACKUP/database.sql"
tar -tzf "$GROWDU_DATA_BACKUP/files.tar.gz" > /dev/null
tar -tzf "$GROWDU_DATA_BACKUP/caddy.tar.gz" > /dev/null

dc run --rm --no-deps migrate npm run typeorm:prod -- migration:show
dc run --rm --no-deps migrate
dc run --rm -T --no-deps migrate npm run typeorm:prod -- migration:show \
  > "$GROWDU_DATA_BACKUP/migration-after.txt"
cat "$GROWDU_DATA_BACKUP/migration-after.txt"
if grep -F '[ ]' "$GROWDU_DATA_BACKUP/migration-after.txt"; then
  printf 'Masih ada migration tertunda. Aplikasi tetap dihentikan.\n'
  exit 1
fi
dc up -d --no-build --no-deps --wait --wait-timeout 180 backend
dc up -d --no-build --no-deps --wait --wait-timeout 180 frontend
dc ps
)
```

Blok memeriksa migration bertanda `[ ]` **sebelum startup**. File
`backend.env`/`compose.production.yaml` pada backup data berasal dari
backup sebelum perubahan; file berawalan `new-release` mencatat konfigurasi rilis
baru untuk diagnosis, bukan pasangan konfigurasi lama untuk restore.
Pastikan tidak ada migration bertanda `[ ]` setelah migrasi. Jika migrasi gagal,
aplikasi tetap berhenti; tinjau log, schema aktual, dan tabel `migrations` sebelum
mencoba lagi. DDL MySQL dapat melakukan implicit commit dan meninggalkan perubahan
parsial. Jangan menjalankan `migration:revert` atau rollback aplikasi secara
otomatis tanpa memeriksa kompatibilitas dan dampak data.

Backup SQL yang tidak kosong dan arsip yang dapat dibaca belum membuktikan restore
berhasil. Uji restore di lingkungan terpisah. Salin backup bertanggal ke luar VPS
dan lindungi/enkripsi karena mencakup data pengguna, secret environment, serta key TLS.
Untuk pemulihan database lengkap, lihat bagian penyimpanan/restore di
[deploy-docker.md](./deploy-docker.md#5-penyimpanan-dan-backup).

## 11. Pengaturan environment dan akun admin

### File yang dipakai

| Lingkungan | File utama di direktori backend VPS | Template untuk instalasi baru |
| ---------- | ----------------------------------- | ----------------------------- |
| Test       | `.env.test`                         | `.env.test.example`           |
| Production | `.env.production`                   | `.env.production.example`     |

`.env.docker` hanya alias kompatibilitas. Untuk update gunakan file utama secara
langsung, termasuk ketika backup, mengubah tag, dan rollback. Jangan menyalin
ulang template di atas file env instalasi aktif: template tidak berisi secret
atau kredensial database yang sudah digunakan.

Pada rilis biasa, yang berubah adalah `GROWDU_IMAGE_TAG` dan variabel baru yang
memang dibutuhkan versi aplikasi. Pertahankan `APP_DOMAIN`, `DB_NAME`, password
MySQL, secret JWT, serta nama Compose project. Kedua VPS sudah memakai secret
berbeda; tidak diperlukan rotasi secret untuk setiap update aplikasi.

### Jika domain atau konfigurasi Caddy berubah

Domain saat ini sudah aktif. Tabel berikut merupakan referensi DNS, bukan
instruksi untuk mengganti record setiap deployment:

| Domain         | Record A untuk `@` |
| -------------- | ------------------ |
| `growdu.my.id` | `139.190.107.136`  |
| `growdu.id`    | `103.196.154.207`  |

Perubahan domain memerlukan backup konfigurasi seperti bagian 10, peninjauan
DNS/sertifikat, serta image frontend baru dengan URL API domain baru. Jangan
mengubah record MX atau record hostname lain sebagai bagian dari update aplikasi.

Jika perubahan Caddy disengaja, siapkan file yang ditinjau di folder build Mac,
bukan menimpanya dengan file container lama pada bagian 4. Catat hash Caddy lama
serta baru secara terpisah. Pemeriksaan kesamaan Caddy di bagian 7 harus diganti
dengan verifikasi perubahan yang ditinjau; jalur frontend rutin memang berhenti
jika konfigurasi aktif berbeda dengan paket rilis.

Setelah image siap, edit `APP_DOMAIN` di file utama pada VPS tujuan, validasi
Compose, lalu recreate backend dan frontend dengan `--no-build --no-deps`.
Tunggu backend sehat sebelum frontend. MySQL tidak perlu dibuat ulang untuk
perubahan domain saja. `PUBLIC_BASE_URL` dan `FRONTEND_ORIGINS` mengikuti
`APP_DOMAIN`; `VITE_API_BASE_URL` harus sesuai saat build frontend.

Verifikasi lewat HTTPS, login ulang pada domain baru, dan periksa URL logo yang
tersimpan di database. Rollback perubahan domain harus memulihkan environment
backend serta image frontend; rollback frontend saja tidak cukup.

### Akun platform admin

Akun `/admin` berada pada database masing-masing VPS dan tetap tersimpan ketika
container diperbarui. Akun test dan production memakai email `admin@email.com`,
dengan password yang berbeda. Jangan menjalankan provisioning pada setiap rilis
atau mengganti password production agar sama dengan test.

Jika memasang lingkungan baru yang belum memiliki akun platform admin, jalankan
blok berikut di **Bash VPS dalam tmux**, setelah profil bagian 3 aktif. Password
akan diminta tanpa ditampilkan dan tidak ditulis sebagai command literal:

```bash
(
set -eu
: "${GROWDU_ENV_FILE:?Jalankan profil VPS bagian 3}"
cd "$GROWDU_BACKEND_DIR"
read -r -p 'Email platform admin: ' PLATFORM_ADMIN_EMAIL
read -r -s -p 'Password platform admin: ' PLATFORM_ADMIN_PASSWORD
printf '\n'
export PLATFORM_ADMIN_EMAIL PLATFORM_ADMIN_PASSWORD
trap 'unset PLATFORM_ADMIN_EMAIL PLATFORM_ADMIN_PASSWORD' EXIT
docker compose --env-file "$GROWDU_ENV_FILE" -f compose.production.yaml \
  exec -T -e PLATFORM_ADMIN_EMAIL -e PLATFORM_ADMIN_PASSWORD \
  backend node dist/commands/provision-platform-admin.js
)
```

Command berhenti jika email sudah terdaftar; ini bukan command reset password.
Kredensial hanya diberikan ke proses provisioning. Aplikasi menyimpan hash
password di database, bukan password asli di runtime env atau frontend.

## 12. Troubleshooting

| Gejala                                 | Langkah berikutnya                                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scp`: file lokal tidak ditemukan      | Pastikan berada di terminal Mac dan gunakan folder rilis yang dicetak saat build.                                                                                              |
| Terminal menampilkan `(END)`           | Tekan `q`; gunakan `git --no-pager …` pada pemeriksaan berikutnya.                                                                                                             |
| Checksum gagal                         | Transfer ulang file yang gagal. Jangan memuat/merilis arsip yang belum lolos checksum.                                                                                         |
| `npm ci` lama / hanya `npm warn`       | Tunggu proses di Mac. Periksa exit status; jangan menjalankan build kedua bersamaan.                                                                                           |
| `docker image load` tampak diam        | Pemuatan bisa tidak mencetak progres. Tunggu prompt/`Loaded image`; periksa RAM dari SSH kedua jika perlu.                                                                     |
| `Broken pipe` / SSH putus              | Sambung kembali dan attach tmux. Periksa proses/status sebelum mengulang perintah.                                                                                             |
| SSH tidak merespons                    | Gunakan console penyedia VPS, periksa CPU/RAM/disk. Jika seluruh server tidak responsif, graceful restart sebagai pemulihan terakhir. Jangan pilih Rebuild/Reinstall.          |
| `health: starting`                     | Tunggu startup selesai. Jika menjadi unhealthy, periksa log service terkait.                                                                                                   |
| Frontend unhealthy / HTTPS gagal       | Periksa Caddyfile yang dibangun, host, environment, port, sertifikat, dan volume Caddy.                                                                                        |
| Tampilan masih lama                    | Cmd+Shift+R atau buka tab privat. Pastikan tag container aktif sesuai rilis dan aset HTML sudah baru.                                                                          |
| Paket rilis ditolak pemeriksaan tujuan | Periksa `environment.txt`, `public-host.txt`, akun SSH, dan profil bagian 3. Build paket untuk domain tujuan; jangan mengedit manifest untuk meloloskan image lingkungan lain. |
| `not a git repository` di production   | Production memakai file rilis dan image Docker. Gunakan manifest commit; Git hanya diperlukan di workspace build Mac.                                                          |
| Login owner berhasil di incognito      | Periksa cache/service worker, tutup tab lama, lalu muat ulang aplikasi. Pastikan URL API dalam request browser sudah memakai domain yang benar.                                |
| Platform admin gagal login             | Gunakan `/admin` dengan akun database lingkungan tersebut. Akun owner berbeda; periksa apakah akun platform admin sudah dibuat sebelum mengubah password.                      |
| Logo bimbel gagal dimuat               | Periksa URL logo pada respons API. URL IP lama atau domain lingkungan lain perlu diperbarui; pastikan file tersedia pada `/uploads/tenant-logos/` di VPS yang benar.           |
| `.env.docker` bukan symlink            | Bandingkan isinya dengan file utama dan backup terlebih dahulu. Jangan menjalankan `sed -i` pada alias atau menyalin environment dari VPS lain.                                |

Perintah diagnosis **VPS**, setelah menjalankan profil bagian 3:

```bash
cd "$HOME/GrowDu/growdu-backend"
dc ps
dc logs --tail 80 frontend
dc logs --tail 80 backend
free -h
df -h /
```

Redaksi token, cookie, credential, atau data pribadi sebelum membagikan log.
Jangan menambahkan swap atau mengubah limit/infrastruktur tanpa memeriksa kondisi
aktual. tmux menjaga sesi; tmux tidak menambah kapasitas RAM.

**Jangan gunakan `docker compose down -v` atau prune volume pada instalasi ini.**
Jangan menghapus uploads, storage privat, atau volume MySQL/Caddy saat membersihkan
image. Pertahankan backup serta image rollback yang masih dibutuhkan.

## 13. Catatan rilis yang sudah berhasil

| Tanggal          | Rilis                      | Hasil                                                                                                                                |
| ---------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 30 November 2026 | `release-20261130T104800Z` | Update backend/frontend; 17 migration selesai; API dan ketiga container sehat.                                                       |
| 30 November 2026 | `release-20261130T135414Z` | Frontend commit `a713e41`; build di Mac, transfer image sekitar 24 MB, hanya container frontend diganti; HTTPS dan API diverifikasi. |

Pada 5 Desember 2026, pemisahan file env dan autentikasi kedua VPS telah
diverifikasi: login, endpoint berotorisasi, refresh session, dan logout berhasil;
password serta token lintas lingkungan ditolak. Tidak ada update image atau
migrasi database yang dijalankan sebagai bagian dari penulisan panduan ini.
Blok berparameter perlu diisi dan diperiksa kembali untuk setiap rilis.
