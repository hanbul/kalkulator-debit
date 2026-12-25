/**
 * Penerima usul perbaikan Kalkulator Debit: satu usulan = satu baris Google Sheet,
 * gambarnya masuk ke folder Drive milik pemilik skrip.
 *
 * Memasang (sekali, sebaiknya memakai akun Google khusus proyek):
 *  1. Buat Google Sheet kosong, lalu Ekstensi > Apps Script. Hapus isinya, tempel seluruh berkas ini, simpan.
 *  2. Pilih fungsi "siapkan" di atas, tekan Jalankan, dan setujui izinnya.
 *  3. Terapkan > Deployment baru > Aplikasi web. Jalankan sebagai: Saya. Yang memiliki akses: Siapa saja.
 *  4. Salin URL aplikasi web (berakhir /exec) ke sel B1 di lembar "Tautan".
 *     Tautan untuk penguji muncul di sel B3.
 *
 * Tautan penguji berisi kode. Jangan ditaruh di tempat umum, termasuk di repo ini.
 * Mengganti kode: ubah sel B2 di lembar "Tautan"; tautan lama langsung tidak berlaku.
 * Mengubah skrip: Terapkan > Kelola deployment > Edit > Versi baru, supaya URL-nya tetap.
 */
var KOLOM = ['ID', 'Diterima', 'Status', 'Jenis', 'Usulan', 'Nama', 'Versi', 'Layar', 'Metode', 'Hasil dan pesan', 'Isian', 'Tulisan di layar', 'Perangkat', 'Dibuat', 'Gambar'];
var STATUS = ['Baru', 'Dikerjakan', 'Selesai', 'Ditolak'];
var BATAS_HARIAN = 200;      // usulan per hari, semua penguji
var BATAS_KIRIMAN = 3000000; // huruf per kiriman, termasuk gambar
var APLIKASI = 'https://hanbul.github.io/kalkulator-debit/index.html';

function siapkan() {
  var buku = SpreadsheetApp.getActiveSpreadsheet(), prop = PropertiesService.getScriptProperties();
  prop.setProperty('buku', buku.getId());
  if (!prop.getProperty('folder')) prop.setProperty('folder', DriveApp.createFolder('Usul Kalkulator Debit - gambar').getId());

  if (!buku.getSheetByName('Usulan')) {
    var usulan = buku.insertSheet('Usulan', 0);
    usulan.getRange(1, 1, 1, KOLOM.length).setValues([KOLOM]).setFontWeight('bold');
    usulan.setFrozenRows(1);
    usulan.getRange(2, 3, usulan.getMaxRows() - 1, 1)
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).build());
  }
  if (!buku.getSheetByName('Tautan')) {
    var tautan = buku.insertSheet('Tautan', 1);
    tautan.getRange('A1:A3').setValues([['URL aplikasi web (/exec)'], ['Kode penguji'], ['Tautan untuk penguji']]).setFontWeight('bold');
    tautan.getRange('B2').setNumberFormat('@').setValue('uji-' + Utilities.getUuid().slice(0, 8));
    tulisTautan(tautan);
  }
}

// dijalankan Google setiap ada sel yang diubah: tautan penguji mengikuti B1 dan B2
function onEdit(e) {
  var lembar = e.range.getSheet();
  if (lembar.getName() === 'Tautan') tulisTautan(lembar);
}
function tulisTautan(lembar) {
  var url = /\/s\/([\w-]+)\/exec/.exec(String(lembar.getRange('B1').getValue())), kode = String(lembar.getRange('B2').getValue()).trim();
  lembar.getRange('B3').setValue(!url ? 'Isi B1 dengan URL yang berakhir /exec' : !/^[\w-]{4,40}$/.test(kode) ? 'Kode di B2: 4 sampai 40 huruf atau angka tanpa spasi'
    : APLIKASI + '?settings=1#uji=' + url[1] + '.' + kode);
}

function doGet() { return ContentService.createTextOutput('Penerima usul Kalkulator Debit aktif.'); }

function doPost(e) {
  var hasil;
  try { hasil = terima(e.postData.contents); } catch (err) {
    console.error(err);
    hasil = { ok: false, pesan: 'Penerima usul sedang bermasalah.' };
  }
  return ContentService.createTextOutput(JSON.stringify(hasil)).setMimeType(ContentService.MimeType.JSON);
}

function terima(isi) {
  if (isi.length > BATAS_KIRIMAN) return { ok: false, pesan: 'Kiriman terlalu besar.' };
  var d = JSON.parse(isi), prop = PropertiesService.getScriptProperties();
  var buku = SpreadsheetApp.openById(prop.getProperty('buku'));
  var kode = String(buku.getSheetByName('Tautan').getRange('B2').getValue()).trim();
  if (!kode || d.kode !== kode) return { ok: false, pesan: 'Tautan uji tidak berlaku lagi. Minta yang baru ke pengelola.' };
  if (typeof d.id !== 'string' || !/^\w[\w-]{7,59}$/.test(d.id) || !String(d.usulan || '').trim()) return { ok: false, pesan: 'Isi usulan tidak lengkap.' };

  var kunci = LockService.getScriptLock();
  kunci.waitLock(30000);
  try {
    var lembar = buku.getSheetByName('Usulan'), akhir = lembar.getLastRow();
    // jawaban sebelumnya mungkin tidak sampai ke ponsel, lalu usulan yang sama dikirim lagi
    if (akhir > 1 && lembar.getRange(2, 1, akhir - 1, 1).createTextFinder(d.id).matchEntireCell(true).findNext()) return { ok: true };

    var hari = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
    var hitung = (prop.getProperty('hitung') || '').split(' '), n = hitung[0] === hari ? Number(hitung[1]) : 0;
    if (n >= BATAS_HARIAN) return { ok: false, pesan: 'Batas usulan hari ini sudah tercapai. Akan dicoba lagi nanti.' };

    var gambar = simpanGambar(d.gambar, d.id, prop.getProperty('folder'));
    var baris = [d.id, new Date(), STATUS[0], teks(d.jenis, 40), teks(d.usulan, 4000), teks(d.nama, 60), teks(d.versi, 20), teks(d.layar, 300), teks(d.metode, 80),
      teks(d.hasil, 2000), teks(d.isian, 4000), teks(d.tulisan, 4000), teks(d.perangkat, 400), teks(d.dibuat, 40), gambar];
    lembar.getRange(akhir + 1, 1, 1, baris.length).setValues([baris]);
    prop.setProperty('hitung', hari + ' ' + (n + 1));
    return { ok: true };
  } finally { kunci.releaseLock(); }
}

// tanda ' di depan: isi kiriman tidak pernah dibaca sebagai rumus oleh Google Sheet
function teks(v, batas) {
  v = String(v === undefined || v === null ? '' : v).slice(0, batas);
  return /^[=+\-@']/.test(v) ? "'" + v : v;
}

function simpanGambar(data, id, folder) {
  var awal = 'data:image/jpeg;base64,';
  if (typeof data !== 'string' || data.indexOf(awal) !== 0) return '';
  var isi = Utilities.base64Decode(data.slice(awal.length));
  if ((isi[0] & 255) !== 0xFF || (isi[1] & 255) !== 0xD8) return ''; // bukan JPEG
  return DriveApp.getFolderById(folder).createFile(Utilities.newBlob(isi, 'image/jpeg', id + '.jpg')).getUrl();
}
