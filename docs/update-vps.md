# Panduan update GrowDu di VPS

Panduan operasional berdasarkan deployment yang berhasil pada **30 November
2026**. Gunakan untuk memperbarui instalasi Docker yang sudah berjalan.
Untuk instalasi pertama, lihat [deploy-docker.md](./deploy-docker.md).

**Alur utama:** ambil Git terbaru → build image di Mac → kirim ke VPS →
verifikasi checksum → backup konfigurasi → ganti container → verifikasi aplikasi.

## 1. Setup yang digunakan

| Item               | Nilai                                          |
| ------------------ | ---------------------------------------------- |
| IP / host publik   | `139.190.107.136`                              |
| Akun SSH           | `abillionaire`                                 |
| SSH key di Mac     | `/Users/noreinovasi/Projects/abillionaire.pem` |
| Workspace di Mac   | `/Users/noreinovasi/Projects/GrowDu`           |
| Workspace di VPS   | `/home/abillionaire/GrowDu`                    |
| Branch aplikasi    | `dev`                                          |
| Compose project    | `growdu-production`                            |
| Compose file       | `growdu-backend/compose.production.yaml`       |
| Environment VPS    | `growdu-backend/.env.docker`                   |
| Frontend / API     | `https://139.190.107.136` / `/api/v1`          |
| Platform image VPS | `linux/amd64` (`uname -m`: `x86_64`)           |
| Kapasitas VPS      | RAM sekitar 1 GB, 1 core, swap 1 GB            |
| Backup VPS         | `~/growdu-release-backups/`                    |

Sesuaikan nilai tersebut jika akun, lokasi project, IP, atau domain berubah.
Backend dan frontend adalah **dua repository Git terpisah**.

### Mengapa build di Mac?

Build paralel di VPS ini pernah membuat server tidak responsif dan memutus SSH.
Build dilakukan di Docker Desktop Mac; VPS hanya memuat dan menjalankan image.
Mac memakai ARM64, sehingga selalu gunakan `--platform linux/amd64`.

### Bedakan terminal Mac dan VPS

- Mac: prompt seperti `noreinovasi@… Projects %`.
- VPS: prompt seperti `abillionaire@Abillionaire:~$`.
- Bar hijau di bawah terminal menandakan sesi **tmux**.

Jalankan `scp` pengiriman image dari **Mac**, bukan dari dalam SSH VPS.
Buka tab Mac kedua dengan **Cmd+T** jika tab pertama sedang dipakai untuk SSH.
Jangan menyalin `.env.docker`, private key, atau password ke Git.

## 2. Pilih jenis update

| Perubahan                                            | Prosedur                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Hanya frontend; API backend tetap kompatibel         | Ikuti bagian 3–9. Tidak perlu migrasi atau restart backend/MySQL.                                           |
| Backend, API, atau database ikut berubah             | Baca bagian 10 dahulu. Jangan menjalankan prosedur frontend saja untuk rilis yang membutuhkan backend baru. |
| MySQL, Compose, volume, network, atau secret berubah | Tinjau sebagai perubahan konfigurasi/infrastruktur terpisah. Prosedur frontend rutin tidak mencakupnya.     |

Sebelum rilis, pastikan source sudah di-commit dan di-push. Gunakan tag image
baru; jangan menimpa tag image rilis lama.

## 3. Periksa VPS dan buka tmux — terminal VPS

Dari **Mac**, login:

```bash
ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 \
  -i /Users/noreinovasi/Projects/abillionaire.pem \
  abillionaire@139.190.107.136
```

Di **VPS**, periksa kondisi awal:

```bash
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
free -h
swapon --show
df -h /
git -C "$HOME/GrowDu/growdu-frontend" status --short --branch
git -C "$HOME/GrowDu/growdu-frontend" diff -- docker/Caddyfile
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
GROWDU_SSH_KEY="$HOME/Projects/abillionaire.pem"
GROWDU_SSH_TARGET=abillionaire@139.190.107.136
GROWDU_PUBLIC_HOST=139.190.107.136
GROWDU_RELEASE_TAG="release-$(date -u +%Y%m%dT%H%M%SZ)"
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
git switch dev
git merge --ff-only origin/dev
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/dev)"
GROWDU_FRONTEND_COMMIT=$(git rev-parse HEAD)

GROWDU_OLD_FRONTEND_COMMIT=$(sshvps \
  'git -C /home/abillionaire/GrowDu/growdu-frontend rev-parse HEAD')

# Berhenti jika versi Git baru juga mengubah Caddyfile.
git diff --exit-code "$GROWDU_OLD_FRONTEND_COMMIT" \
  "$GROWDU_FRONTEND_COMMIT" -- docker/Caddyfile

git archive HEAD | tar -x -C "$GROWDU_BUILD_CONTEXT"
sshvps 'docker exec growdu-production-frontend-1 cat /etc/caddy/Caddyfile' \
  > "$GROWDU_BUILD_CONTEXT/docker/Caddyfile"
test "$(shasum -a 256 "$GROWDU_BUILD_CONTEXT/docker/Caddyfile" | awk '{print $1}')" = \
  "$(sshvps 'sha256sum /home/abillionaire/GrowDu/growdu-frontend/docker/Caddyfile' | awk '{print $1}')"

mkdir -p "$GROWDU_RELEASE_DIR"
printf '%s\n' "$GROWDU_RELEASE_TAG" > "$GROWDU_RELEASE_DIR/release-tag.txt"
printf '%s\n' "$GROWDU_FRONTEND_COMMIT" > "$GROWDU_RELEASE_DIR/frontend-commit.txt"
shasum -a 256 "$GROWDU_BUILD_CONTEXT/docker/Caddyfile" \
  | awk '{print $1}' > "$GROWDU_RELEASE_DIR/caddy-sha256.txt"
printf 'Tag rilis: %s\nFolder rilis Mac: %s\n' \
  "$GROWDU_RELEASE_TAG" "$GROWDU_RELEASE_DIR"
```

Catat tag rilis yang dicetak. **Jangan membuat tag baru lagi saat meneruskan
rilis yang sama**, termasuk setelah SSH terputus.

Jika pemeriksaan working tree gagal, commit/simpan perubahan lokal terlebih dahulu.
Jika fast-forward gagal, periksa perbedaan branch; jangan melakukan force/reset.
Jika pemeriksaan Caddyfile menampilkan perubahan, gabungkan konfigurasi terbaru
dengan penyesuaian HTTPS VPS secara manual dan tinjau sebelum build.

### Konfigurasi HTTPS yang harus dipertahankan

Instalasi IP ini memakai penyesuaian Caddy `default_sni` serta issuer ACME dengan
profil `shortlived`. Caddyfile repository mungkin belum memiliki penyesuaian VPS.
Karena itu, blok di atas mengambil Caddyfile dari **container frontend aktif** ke **folder
build sementara**, tanpa mengubah working tree Mac. Hash file source VPS juga
harus sama dengan file di container; jika berbeda, tinjau perubahan yang belum dirilis dahulu.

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
shasum -a 256 images.tar.gz release-tag.txt *-commit.txt \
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
mkdir -p /home/abillionaire/growdu-release-inbox/$GROWDU_RELEASE_TAG"

scp -o ServerAliveInterval=30 -i "$GROWDU_SSH_KEY" \
  "$GROWDU_RELEASE_DIR/images.tar.gz" \
  "$GROWDU_RELEASE_DIR/release-tag.txt" \
  "$GROWDU_RELEASE_DIR/"*-commit.txt \
  "$GROWDU_RELEASE_DIR/caddy-sha256.txt" \
  "$GROWDU_RELEASE_DIR/SHA256SUMS" \
  "$GROWDU_SSH_TARGET:growdu-release-inbox/$GROWDU_RELEASE_TAG/"
```

Tunggu semua file selesai ditransfer. Transfer ini tidak membutuhkan tmux di Mac.
File checksum memakai nama relatif agar dapat diperiksa langsung dari folder inbox VPS.

## 7. Update frontend — terminal VPS dalam tmux

Kembali ke tab VPS. Ganti **satu placeholder tag** di bawah dengan tag dari
langkah 4. Jangan menyalin tag contoh rilis lama.

Tahap pemuatan image dan Git masih membiarkan aplikasi berjalan. Pergantian
container frontend menimbulkan jeda singkat pada UI dan proxy API. Proses backend
dan MySQL tidak dihentikan; tidak ada migrasi database pada jalur ini.

```bash
(
set -eu
umask 077
unset GROWDU_IMAGE_TAG

GROWDU_RELEASE_TAG=GANTI_DENGAN_TAG_DARI_MAC
GROWDU_INBOX="$HOME/growdu-release-inbox/$GROWDU_RELEASE_TAG"
GROWDU_BACKUP_DIR="$HOME/growdu-release-backups/$GROWDU_RELEASE_TAG/pre-update-$(date -u +%Y%m%dT%H%M%SZ)"

cd "$GROWDU_INBOX"
sha256sum -c SHA256SUMS
test "$(cat release-tag.txt)" = "$GROWDU_RELEASE_TAG"
GROWDU_FRONTEND_COMMIT=$(cat frontend-commit.txt)
test "$(sha256sum "$HOME/GrowDu/growdu-frontend/docker/Caddyfile" | awk '{print $1}')" = "$(cat caddy-sha256.txt)"
test "$(docker exec growdu-production-frontend-1 sha256sum /etc/caddy/Caddyfile | awk '{print $1}')" = "$(cat caddy-sha256.txt)"
GROWDU_OLD_TAG=$(sed -n 's/^GROWDU_IMAGE_TAG=//p' "$HOME/GrowDu/growdu-backend/.env.docker")
test "$(docker inspect growdu-production-frontend-1 --format '{{.Config.Image}}')" = "growdu-frontend:$GROWDU_OLD_TAG"

mkdir -p "$GROWDU_BACKUP_DIR"
cp "$HOME/GrowDu/growdu-backend/.env.docker" "$GROWDU_BACKUP_DIR/backend.env.docker"
cp "$HOME/GrowDu/growdu-backend/compose.production.yaml" "$GROWDU_BACKUP_DIR/compose.production.yaml"
cp "$HOME/GrowDu/growdu-frontend/docker/Caddyfile" "$GROWDU_BACKUP_DIR/Caddyfile"
git -C "$HOME/GrowDu/growdu-frontend" rev-parse HEAD > "$GROWDU_BACKUP_DIR/frontend-commit.txt"
git -C "$HOME/GrowDu/growdu-frontend" diff --binary HEAD > "$GROWDU_BACKUP_DIR/frontend.patch"
docker inspect --format '{{.Name}} {{.Config.Image}} {{.Image}}' \
  growdu-production-frontend-1 growdu-production-backend-1 growdu-production-mysql-1 \
  > "$GROWDU_BACKUP_DIR/running-images.txt"
docker inspect --format '{{.Image}}' growdu-production-frontend-1 > "$GROWDU_BACKUP_DIR/frontend-image-id.txt"
docker inspect --format '{{.Config.Image}}' growdu-production-frontend-1 > "$GROWDU_BACKUP_DIR/frontend-image-ref.txt"
printf 'Backup konfigurasi: %s\n' "$GROWDU_BACKUP_DIR"

docker image load --input "$GROWDU_INBOX/images.tar.gz"
test "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "growdu-frontend:$GROWDU_RELEASE_TAG")" = linux/amd64

cd "$HOME/GrowDu/growdu-frontend"
git fetch origin
git --no-pager merge --ff-only "$GROWDU_FRONTEND_COMMIT"
test "$(git rev-parse HEAD)" = "$GROWDU_FRONTEND_COMMIT"

cd "$HOME/GrowDu/growdu-backend"
dc() {
  docker compose --env-file .env.docker -f compose.production.yaml "$@"
}

# Compose memakai satu tag bersama. Beri alias pada image lama, tanpa rebuild/restart.
docker image tag "$(docker inspect growdu-production-backend-1 --format '{{.Image}}')" "growdu-backend:$GROWDU_RELEASE_TAG"
docker image tag "$(docker inspect growdu-production-mysql-1 --format '{{.Image}}')" "growdu-mysql:$GROWDU_RELEASE_TAG"

sed -i "s/^GROWDU_IMAGE_TAG=.*/GROWDU_IMAGE_TAG=$GROWDU_RELEASE_TAG/" .env.docker
grep -qx "GROWDU_IMAGE_TAG=$GROWDU_RELEASE_TAG" .env.docker
dc config --quiet
dc config --images | grep -Fx "growdu-frontend:$GROWDU_RELEASE_TAG"

if ! dc up -d --no-build --no-deps --wait --wait-timeout 180 frontend; then
  cp "$GROWDU_BACKUP_DIR/backend.env.docker" .env.docker
  docker image tag "$(cat "$GROWDU_BACKUP_DIR/frontend-image-id.txt")" "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
  dc config --images | grep -Fx "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
  dc up -d --no-build --no-deps --wait --wait-timeout 180 frontend
  printf 'Update gagal; frontend telah kembali ke image sebelumnya.\n'
  exit 1
fi

dc ps
curl --fail-with-body --connect-timeout 10 --max-time 30 \
  https://139.190.107.136/api/v1
printf '\nRilis aktif: %s\nBackup: %s\n' "$GROWDU_RELEASE_TAG" "$GROWDU_BACKUP_DIR"
)
```

`--no-deps` membatasi pergantian pada frontend. Backend/MySQL dapat tetap
menampilkan **nama tag lama** di `docker ps`; itu sesuai prosedur ini.
Alias image baru menunjuk isi image yang sama agar konfigurasi tag bersama tetap lengkap.

Jika checksum, perbandingan Caddyfile, Git, konfigurasi, atau perintah lain gagal,
berhenti dan periksa penyebabnya. Jangan mengulang seluruh blok secara membabi buta.
Jika kegagalan terjadi sesudah perubahan `.env.docker` tetapi sebelum pergantian
container berhasil, gunakan backup yang dicetak untuk memulihkan konfigurasi.

## 8. Verifikasi akhir

Di **Mac**, uji akses publik dengan verifikasi sertifikat tetap aktif:

```bash
curl --fail-with-body --connect-timeout 10 --max-time 30 https://139.190.107.136/login
curl --fail-with-body --connect-timeout 10 --max-time 30 https://139.190.107.136/api/v1
```

Respons API yang diharapkan:

```json
{ "service": "growdu-backend", "status": "ok" }
```

Di browser buka **https://139.190.107.136/login**, lalu **Cmd+Shift+R** di Mac.
Periksa login menggunakan akun sendiri, tampilan desktop, dan alur mobile
**Lanjut → form login → chevron kembali**. Refresh pada route langsung harus
tetap membuka aplikasi. Periksa juga halaman/fitur yang diubah dalam rilis.

Container `healthy` dan endpoint status `ok` adalah pemeriksaan proses HTTP;
keduanya belum membuktikan seluruh alur autentikasi/transaksi berjalan.
Jangan gunakan `curl -k` untuk menyatakan HTTPS berhasil.

Catat tag, commit, lokasi backup, waktu deployment, dan hasil verifikasi.

## 9. Rollback frontend setelah deployment

Jalur ini berlaku untuk update **frontend saja**, tanpa migrasi schema atau
perubahan backend yang membuat versi frontend lama tidak kompatibel.

Di **VPS dalam tmux**, isi path backup yang benar dari output langkah 7:

```bash
(
set -eu
unset GROWDU_IMAGE_TAG
GROWDU_BACKUP_DIR="$HOME/growdu-release-backups/GANTI_TAG/pre-update-GANTI_WAKTU"
cd "$HOME/GrowDu/growdu-backend"
test -s "$GROWDU_BACKUP_DIR/backend.env.docker"
docker image inspect "$(cat "$GROWDU_BACKUP_DIR/frontend-image-id.txt")" > /dev/null
docker image tag "$(cat "$GROWDU_BACKUP_DIR/frontend-image-id.txt")" "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
cp "$GROWDU_BACKUP_DIR/backend.env.docker" .env.docker
docker compose --env-file .env.docker -f compose.production.yaml config --quiet
docker compose --env-file .env.docker -f compose.production.yaml config --images \
  | grep -Fx "$(cat "$GROWDU_BACKUP_DIR/frontend-image-ref.txt")"
docker compose --env-file .env.docker -f compose.production.yaml \
  up -d --no-build --no-deps --wait --wait-timeout 180 frontend
docker compose --env-file .env.docker -f compose.production.yaml ps
curl --fail-with-body --connect-timeout 10 --max-time 30 https://139.190.107.136/api/v1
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
2. Periksa `git status` dan `git diff` di VPS untuk kedua repo. Review setiap
   penyesuaian backend lokal; jangan mengabaikan atau menyalinnya otomatis ke rilis.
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

Pastikan `git rev-parse HEAD` backend sama dengan `git rev-parse origin/dev`;
ketika memperbarui source VPS, pastikan HEAD akhirnya persis commit rilis.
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
shasum -a 256 images.tar.gz release-tag.txt *-commit.txt caddy-sha256.txt > SHA256SUMS
```

Gunakan langkah 6 untuk mengirim arsip dan manifest baru; wildcard `*-commit.txt`
ikut mengirim kedua commit. Periksa `sha256sum -c SHA256SUMS` di VPS sebelum load.
Sertakan kedua commit serta konfigurasi rilis dalam catatan. Jangan memakai
checksum lama setelah mengganti arsip. Di VPS, periksa checksum, muat image,
backup konfigurasi/source lokal, lalu fast-forward kedua repo ke commit yang
sesuai. Beri alias tag baru pada image MySQL aktif; **jangan** mengganti image
backend baru dengan alias image backend lama seperti pada jalur frontend saja.

### Backup data sebelum migrasi — VPS

**Sebelum mengubah environment, Compose, atau source VPS**, simpan konfigurasi lama:

```bash
umask 077
GROWDU_CONFIG_BACKUP_DIR="$HOME/growdu-release-backups/pre-config-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$GROWDU_CONFIG_BACKUP_DIR"
cp "$HOME/GrowDu/growdu-backend/.env.docker" "$GROWDU_CONFIG_BACKUP_DIR/backend.env.docker"
cp "$HOME/GrowDu/growdu-backend/compose.production.yaml" "$GROWDU_CONFIG_BACKUP_DIR/compose.production.yaml"
docker inspect --format '{{.Name}} {{.Config.Image}} {{.Image}}' \
  growdu-production-frontend-1 growdu-production-backend-1 growdu-production-mysql-1 \
  > "$GROWDU_CONFIG_BACKUP_DIR/running-images.txt"
printf 'Backup konfigurasi lama: %s\n' "$GROWDU_CONFIG_BACKUP_DIR"
```

Catat path ini; backup data berikut membutuhkan **konfigurasi sebelum perubahan**.
Siapkan tag baru di `.env.docker` setelah image lengkap tersedia dan konfigurasi
lama sudah disimpan. Periksa `docker compose ... config --quiet`. Gunakan nama
project yang sama agar named volume yang dipakai tetap sama.

Periksa prasyarat khusus migration sebelum downtime. Contoh pada rilis
`UseCalendarPayrollPeriods`: migration menolak payroll lama yang belum memakai
rentang satu bulan kalender sebelum tanggal bayar. **Jangan** mengubah tanggal
atau menghapus histori untuk melewati guard. Tinjau transisi datanya dahulu.

Setelah persiapan lengkap, di **VPS dalam tmux**:

```bash
(
set -eu
umask 077
cd "$HOME/GrowDu/growdu-backend"
unset GROWDU_IMAGE_TAG
GROWDU_CONFIG_BACKUP_DIR="$HOME/growdu-release-backups/pre-config-GANTI_WAKTU"
test -s "$GROWDU_CONFIG_BACKUP_DIR/backend.env.docker"
dc() { docker compose --env-file .env.docker -f compose.production.yaml "$@"; }
GROWDU_DATA_BACKUP="$HOME/growdu-release-backups/pre-migration-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$GROWDU_DATA_BACKUP"
cp "$GROWDU_CONFIG_BACKUP_DIR/backend.env.docker" "$GROWDU_DATA_BACKUP/backend.env.docker"
cp "$GROWDU_CONFIG_BACKUP_DIR/compose.production.yaml" "$GROWDU_DATA_BACKUP/compose.production.yaml"
cp .env.docker "$GROWDU_DATA_BACKUP/new-release.env.docker"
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
`backend.env.docker`/`compose.production.yaml` pada backup data berasal dari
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

## 11. Memasang domain pada instalasi yang sudah berjalan

Domain aplikasi yang digunakan adalah **`growdu.my.id`**. Perubahan domain
memerlukan environment backend baru dan image frontend baru; jangan langsung
menjalankan skrip update frontend saja pada bagian 7.

### Arahkan DNS

Di penyedia DNS yang menjadi nameserver aktif domain, buat record berikut:

| Type | Name  | Value             | TTL          |
| ---- | ----- | ----------------- | ------------ |
| A    | `@`   | `139.190.107.136` | Auto/default |

Record `@` mengarahkan domain utama `growdu.my.id` ke VPS. Jangan mengubah
record email/MX atau record subdomain lain. Periksa record yang bertabrakan pada
hostname yang sama; gunakan AAAA hanya jika IPv6 VPS memang sudah dikonfigurasi
dan dapat diakses.

Jika memakai Cloudflare, gunakan **DNS only** terlebih dahulu agar pengujian
langsung menuju Caddy di VPS. Tunggu hingga hasil DNS menunjuk ke IP VPS:

```bash
# Terminal Mac.
dig +short A growdu.my.id
dig +short AAAA growdu.my.id
```

Record A harus menghasilkan `139.190.107.136`. Untuk setup IPv4 ini, record AAAA
tidak diperlukan. Pastikan port TCP 80 dan 443 tetap dapat diakses dari internet.
Caddy dapat menerbitkan dan memperbarui sertifikat HTTPS secara otomatis setelah
domain dan akses jaringan sesuai.

### Siapkan konfigurasi dan rilis

1. Backup `.env.docker`, Compose, Caddyfile aktif, dan ID image yang sedang
   berjalan **sebelum perubahan**, seperti persiapan backup pada bagian 10.
2. Siapkan salinan Caddyfile aktif untuk build baru. Hapus blok `tls` khusus
   issuer ACME dengan `profile shortlived` yang dipakai untuk sertifikat IP.
   Pertahankan blok situs `{$APP_DOMAIN}`, reverse proxy API, pembatasan path
   privat, SPA, dan healthcheck. `default_sni {$APP_DOMAIN}` boleh dipertahankan.
   Caddyfile ini masuk ke image saat build, sehingga mengedit source di VPS saja
   belum mengubah container yang berjalan.
3. Build image frontend di Mac untuk `linux/amd64`, memakai Caddyfile domain
   yang telah ditinjau dan build argument
   `VITE_API_BASE_URL=https://growdu.my.id/api/v1`. Validasi Caddy dengan
   environment `APP_DOMAIN=growdu.my.id` dan email ACME yang valid.
   Transfer image serta checksum seperti alur sebelumnya. Pada rilis domain ini,
   langkah yang menyalin Caddyfile IP aktif serta pemeriksaan kesamaan hash di
   bagian 4/7 perlu disesuaikan dengan perubahan Caddyfile yang memang disengaja;
   jangan menimpa konfigurasi domain baru dengan file IP lama.
4. Setelah image baru siap, ubah `APP_DOMAIN=growdu.my.id` pada
   `growdu-backend/.env.docker` di VPS. Isinya hanya hostname, tanpa `https://`,
   port, atau path. Pastikan `ACME_EMAIL` berisi email yang dapat dihubungi.
   Compose yang digunakan saat ini otomatis menurunkan `PUBLIC_BASE_URL` dan
   `FRONTEND_ORIGINS` backend dari `APP_DOMAIN`.
5. Gunakan tag rilis baru untuk frontend dan alias image backend/MySQL yang
   sedang berjalan, seperti pola penandaan pada bagian 7. Setelah konfigurasi
   divalidasi, recreate **backend dan frontend** dengan `--no-build --no-deps`,
   tunggu backend sehat sebelum frontend. Backend perlu dibuat ulang agar
   environment domain diterapkan. MySQL tidak perlu dibuat ulang dan perubahan
   domain saja tidak memerlukan migrasi database. Pertahankan nama project,
   seluruh volume, password database, serta secret autentikasi.

Frontend perlu dibangun ulang karena variable Vite disisipkan ke bundle pada
waktu build. Jangan menjalankan build di VPS 1 GB ini.

### Verifikasi dan pemulihan

Buka `https://growdu.my.id/login` dan periksa API:

```bash
# Terminal Mac.
curl --fail --show-error --silent https://growdu.my.id/api/v1
curl --fail --show-error --silent --output /dev/null https://growdu.my.id/login
```

Periksa sertifikat tanpa melewati verifikasi TLS, login, serta request API pada
browser. Login ulang pada domain baru; periksa logo/tautan yang mungkin masih
menyimpan URL IP absolut. Bila gagal, tinjau log Caddy dan DNS. Untuk rollback,
pulihkan environment dan image frontend lama dari backup, lalu recreate backend
dengan environment lama serta frontend dengan image lama. Rollback frontend saja
tidak mengembalikan environment domain backend.

Rujukan: [pengelolaan DNS](https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/),
[Caddy Automatic HTTPS](https://caddyserver.com/docs/automatic-https), dan
[environment Vite](https://vite.dev/guide/env-and-mode).

## 12. Troubleshooting

| Gejala                            | Langkah berikutnya                                                                                                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scp`: file lokal tidak ditemukan | Pastikan berada di terminal Mac dan gunakan folder rilis yang dicetak saat build.                                                                                     |
| Terminal menampilkan `(END)`      | Tekan `q`; gunakan `git --no-pager …` pada pemeriksaan berikutnya.                                                                                                    |
| Checksum gagal                    | Transfer ulang file yang gagal. Jangan memuat/merilis arsip yang belum lolos checksum.                                                                                |
| `npm ci` lama / hanya `npm warn`  | Tunggu proses di Mac. Periksa exit status; jangan menjalankan build kedua bersamaan.                                                                                  |
| `docker image load` tampak diam   | Pemuatan bisa tidak mencetak progres. Tunggu prompt/`Loaded image`; periksa RAM dari SSH kedua jika perlu.                                                            |
| `Broken pipe` / SSH putus         | Sambung kembali dan attach tmux. Periksa proses/status sebelum mengulang perintah.                                                                                    |
| SSH tidak merespons               | Gunakan console penyedia VPS, periksa CPU/RAM/disk. Jika seluruh server tidak responsif, graceful restart sebagai pemulihan terakhir. Jangan pilih Rebuild/Reinstall. |
| `health: starting`                | Tunggu startup selesai. Jika menjadi unhealthy, periksa log service terkait.                                                                                          |
| Frontend unhealthy / HTTPS gagal  | Periksa Caddyfile yang dibangun, host, environment, port, sertifikat, dan volume Caddy.                                                                               |
| Tampilan masih lama               | Cmd+Shift+R atau buka tab privat. Pastikan tag container aktif sesuai rilis dan aset HTML sudah baru.                                                                 |

Perintah diagnosis **VPS**:

```bash
cd "$HOME/GrowDu/growdu-backend"
docker compose --env-file .env.docker -f compose.production.yaml ps
docker compose --env-file .env.docker -f compose.production.yaml logs --tail 80 frontend
docker compose --env-file .env.docker -f compose.production.yaml logs --tail 80 backend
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

Panduan baru ini diperiksa sintaks blok Bash-nya. Rangkaian berparameter di atas
tidak dijalankan ulang sebagai deployment saat penulisan dokumentasi; hasil
production yang tercatat adalah dua rilis tersebut.
