# Cumie Darat 🦑 → sekarang CUMIE Navigasi Darat

Cumie Darat sudah digabung ke **CUMIE** (repo aryameiko/meiko, folder `darat/`). Situs ini hanya mengarahkan ke https://aryameiko.github.io/Meiko/darat/. Kode di bawah adalah versi terakhir sebelum digabung (v0.4.1).

Aplikasi peta (PWA) seperti peta navigasi biasa, ditambah **obrolan** dan **posisi semua pengguna yang sedang online**.

Live: https://aryameiko.github.io/cumie-darat/

## Fitur (v0.2)
- Peta darat (MapLibre GL + OpenFreeMap, data OpenStreetMap), tombol lokasi saya + mode ikuti.
- Cari tempat/alamat (Photon), tekan lama di peta untuk memilih titik.
- Rute titik ke titik: kolom atas berisi Lokasi awal dan Tujuan, dengan posisi saat ini, pencarian, orang online, atau ketuk peta; tombol ⇅ untuk menukar.
- Rute mobil, motor, sepeda, jalan kaki (Valhalla di valhalla1.openstreetmap.de; cadangan OSRM di routing.openstreetmap.de). Semua mode menghindari kapal ferry kecuali tidak ada jalan lain; motor menghindari tol, petunjuk belokan berbahasa Indonesia, mode navigasi dengan hitung ulang rute otomatis.
- Semua pengguna online terlihat di peta (bisa disembunyikan di profil, atau mode tidak terlihat).
- Obrolan umum + obrolan pribadi terenkripsi ujung-ke-ujung, kirim lokasi, blokir pengguna.
- Avatar hewan laut (cumi, gurita, hiu, ikan, lumba-lumba, paus, kepiting, dll.) yang meluncur halus, menghadap arah gerak, dan bergoyang saat bergerak.
- Rute per kendaraan: motor otomatis menghindari tol; mobil menampilkan pilihan lewat tol vs tanpa tol beserta perkiraan biaya tol (rata-rata ±Rp 1.000/km, minimal Rp 10.000 per ruas, golongan diatur di profil).
- Kecepatan tampil saat bergerak; pesan (tanpa suara) di atas 100 km/j dan setelah 4 jam berkendara tanpa henti (UU 22/2009 Pasal 90), keduanya bisa diatur di profil.
- Profil: nama panggilan, hewan laut, warna, golongan kendaraan. Tanpa server sendiri: posisi & pesan lewat relay Nostr publik (diadaptasi dari MEIKO Fleet & Chat).

## Struktur
- `js/core/geo.js` jarak, format, teks belokan; `js/core/live.js` klien relay terenkripsi. Keduanya bisa diuji di Node.
- `js/app.js` antarmuka. `vendor/` MapLibre GL 5.24.1 (BSD-3), noble-curves/hashes (MIT).
- Tes: `node tests/run-tests.js`.

## Catatan
- Server rute & pencarian publik hanya untuk pemakaian ringan. Jika pengguna sudah banyak, pasang server sendiri atau layanan berbayar.
- Kunci ruang publik ada di kode, jadi siapa pun yang membaca kode bisa melihat posisi publik. Login + kunci dari server direncanakan untuk versi berikutnya.
- Naikkan `CACHE_VERSION` di `service-worker.js` setiap rilis.

Peta © OpenFreeMap, data © kontributor OpenStreetMap.
