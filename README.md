# Kalkulator Debit

Kalkulator debit untuk jaringan irigasi, dipakai di lapangan lewat ponsel dan
tetap berfungsi tanpa sinyal (offline). Rumus setiap metode bersumber dari
literatur/standar dan ditulis sebagai file YAML, sehingga metode baru dapat
ditambahkan tanpa mengubah kode.

Discharge calculator for irrigation field engineers. Works offline; each
calculation method is a YAML file based on published literature/standards.

## Metode yang tersedia

| Metode | File | Sumber |
|---|---|---|
| Pintu sorong (aliran bebas & tenggelam) | `methods/pintu-sorong.yaml` | lihat kolom `reference` |
| Ambang lebar persegi | `methods/ambang-lebar.yaml` | SNI 8137:2015, ISO 3846:2008 |
| Debit umum Q = C·(h1−h0)^a | `methods/debit-umum.yaml` | kalibrasi lokasi |
| Tabel h–Q | `methods/tabel-hq.yaml` | tabel milik lokasi |
| Tabel hulu–hilir, misalnya flume | `methods/tabel-h1-h2.yaml` | tabel milik lokasi |
| Current meter (mid-section dan mean-section) | `methods/current-meter.yaml` | SNI 8066:2015, USBR Water Measurement Manual |
| Pelampung permukaan | `methods/pelampung.yaml` | SNI 8066:2015, USBR Water Measurement Manual |

## Fitur

- Hitung debit dari tinggi muka air dan dimensi bangunan
- Simpan parameter lokasi (dimensi tidak perlu diketik ulang)
- Simpan tabel debit per lokasi, diketik atau dari berkas Excel/CSV
- Catat pengukuran, lihat catatan di aplikasi, unduh sebagai Excel (.xlsx) atau CSV
- Cadangan lengkap (.zip) yang bisa dipulihkan di ponsel lain; impor lokasi dari CSV
- Tambah metode hitung sendiri dari berkas YAML, tersimpan di ponsel (contoh: `methods/contoh-metode.yaml`)
- Pasang sebagai aplikasi (PWA), bekerja offline

## Menjalankan

Tidak perlu build. Buka `index.html` lewat server statis apa pun (service
worker butuh `http://localhost` atau HTTPS), misalnya di Windows:

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

lalu buka http://127.0.0.1:5500/

## Uji

Buka di browser: `test/engine.test.html`, `test/pintu-sorong.test.html`, dan
`test/data.test.html` (penyimpanan, ekspor, impor).

## Menambah metode

Untuk dipakai sendiri: unduh contoh di Hitung cepat > menu ⋮ > Metode sendiri,
ubah isinya, lalu impor di layar yang sama. Untuk metode bawaan aplikasi:

Salin salah satu file di `methods/`, ubah variabel dan langkah hitungnya, lalu
daftarkan di `methods/index.yaml`. Format langkah hitung dijelaskan di kepala
`shared/engine.js`. Setiap metode wajib mengisi `version` dan
`reference`.

## Lisensi

- Kode: MIT (`LICENSE`)
- File metode (`methods/*.yaml`): CC BY 4.0 (`methods/LICENSE.md`)

Hasil perhitungan adalah alat bantu; pengguna bertanggung jawab memeriksa
kesesuaian metode dengan kondisi bangunan di lapangan.
