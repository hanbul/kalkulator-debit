// Penyimpanan data di ponsel (IndexedDB): lokasi, pengukuran, foto. Tanpa DOM.
//
// locations:    { name, method, values, sub?, units?, sharedH1?, table?, tool? }
//   tool = id alat bawaan, hanya untuk current meter
//   table = id tabel h–Q yang sedang dipakai, hanya untuk metode tabel
//   sharedH1 = peilschaal hulu dipakai bersama, sama untuk satu bangunan
//   values selalu cm; units = satuan tampilan yang bukan bawaan, lihat UNITS di files.js
//   sub = kode sub-lokasi yang diketik pengguna ("ka", "ki2"); name = bangunan + ' ' + sub ("BMK1 ka").
//   Tanpa sub, lokasi itu bangunannya sendiri. Catatan hanya menyimpan name.
//   values = dimensi + koreksi peilschaal (h1_nol, h1_miring, h2_nol, h2_miring; tidak ada = 0)
//     + batas wajar bacaan (h1_min, h1_max; tidak ada = 0 dan 100)
// measurements: { id, t, loc, m, ver, in, Q, ls, note, warn, read, photo, recalc?, edited?, by?, memo?, table?, survey? }
//   t = waktu ISO (UTC); loc = '' untuk hitung cepat; ver = versi metode;
//   in = bacaan + dimensi menurut nama, dan koreksi peilschaal bila bukan 0; read = cara baca; photo = id foto atau null;
//   recalc = Q hasil hitung ulang (l/s), hanya bila berbeda saat impor;
//   edited = waktu terakhir catatan diubah, hanya bila pernah diubah;
//   memo = catatan lapangan yang diketik petugas, hanya bila diisi (note = keterangan dari hitungan);
//   by = nama pengamat, hanya bila diisi di Setelan; table = id tabel h–Q yang dipakai saat mencatat;
//   survey = daftar titik ukur metode kecepatan–luas, bentuknya di files.js; in-nya kosong
// photos:       { id, type, blob } — disiapkan untuk fase 6
// meta:         { k, v } — 'migrated': data lama sudah dipindah; 'pins': nama bangunan yang disematkan, berurutan;
//               'settings': setelan aplikasi { gap, by, uji }; 'usul:<id>': usul perbaikan yang belum terkirim;
//               'method:<id>@<versi>': metode buatan pengguna { id, ver, text, hidden? },
//               text = isi berkas YAML apa adanya; hidden = sudah dihapus dari pilihan, disimpan untuk catatan lama;
//               'alat:<id>': alat ukur arus, bentuknya di files.js. Boleh diubah: catatan menyimpan salinannya sendiri;
//               'tabel:<id>': tabel h–Q { id, h, h2?, q }, selalu cm dan l/s. Isinya tidak pernah diubah:
//               tabel yang diganti mendapat id baru dan yang lama tetap ada untuk catatan lama
(function (root) {
  'use strict';

  var DATA = ['locations', 'measurements', 'photos'];
  var GAP = 60; // menit
  var db = null;

  function newId() {
    if (root.crypto.randomUUID) return root.crypto.randomUUID();
    var b = root.crypto.getRandomValues(new Uint8Array(16)), s = '';
    for (var i = 0; i < 16; i++) s += (b[i] + 256).toString(16).slice(1);
    return s;
  }

  // Menjalankan work(tx, set); selesai hanya setelah data benar-benar tertulis.
  // Bila ada yang gagal, seluruh perubahan dibatalkan.
  function transact(names, mode, work) {
    return new Promise(function (resolve, reject) {
      var result, failure = null;
      var tx = mode === 'readwrite' ? db.transaction(names, mode, { durability: 'strict' }) : db.transaction(names, mode);
      function stop(e) { failure = failure || e; try { tx.abort(); } catch (x) { /* sudah berhenti */ } }
      tx.oncomplete = function () { resolve(result); };
      tx.onabort = function () { reject(failure || tx.error || new Error('Penyimpanan gagal.')); };
      try { work(tx, function (v) { result = v; }, stop); } catch (e) { stop(e); }
    });
  }

  function readOld(key) {
    try { return JSON.parse(root.localStorage.getItem(key)); } catch (e) { return null; }
  }

  // sebelum v3.0 isian disimpan seperti diketik ("0,61"); di sini selalu bertitik
  function tidy(values) {
    var o = {};
    Object.keys(values || {}).forEach(function (id) {
      var v = String(values[id]).trim();
      o[id] = /^-?\d*,\d*$/.test(v) ? v.replace(',', '.') : v;
    });
    return o;
  }

  // Data v3.0 (localStorage) -> IndexedDB. Tanda "migrated" ditulis dalam transaksi yang
  // sama, setelah isi dibaca kembali dan cocok. Kunci lama sengaja tidak dihapus.
  function migrate(old) {
    var locs = old.locations || {}, log = old.log || [];
    var locRows = Object.keys(locs).map(function (name) {
      return { name: name, method: locs[name].method, values: tidy(locs[name].values) };
    });
    var rows = log.map(function (e) {
      return {
        id: newId(), t: e.t, loc: e.loc || '', m: e.m, ver: '1.0', in: tidy(e.in),
        Q: e.Q, ls: e.ls, note: '', warn: e.warn || [], read: 'manual', photo: null
      };
    });
    return transact(['locations', 'measurements', 'meta'], 'readwrite', function (tx, set, stop) {
      var meta = tx.objectStore('meta');
      meta.get('migrated').onsuccess = function (ev) {
        if (ev.target.result) return;
        var ls = tx.objectStore('locations'), ms = tx.objectStore('measurements');
        locRows.forEach(function (r) { ls.put(r); });
        rows.forEach(function (r) { ms.put(r); });
        var wrong = 0;
        function same(want) {
          return function (e) { if (JSON.stringify(e.target.result) !== JSON.stringify(want)) wrong++; };
        }
        locRows.forEach(function (r) { ls.get(r.name).onsuccess = same(r); });
        rows.forEach(function (r) { ms.get(r.id).onsuccess = same(r); });
        meta.count().onsuccess = function () { // berjalan setelah semua pembacaan di atas
          if (wrong) return stop(new Error('Pemindahan data lama gagal diperiksa (' + wrong + ' berbeda).'));
          meta.put({ k: 'migrated', v: { at: new Date().toISOString(), locations: locRows.length, measurements: rows.length } });
        };
      };
    });
  }

  // name dan old hanya diisi oleh pengujian
  function open(name, old) {
    return new Promise(function (resolve, reject) {
      var req = root.indexedDB.open(name || 'kalkulator-debit', 1);
      req.onupgradeneeded = function () {
        var d = req.result;
        d.createObjectStore('locations', { keyPath: 'name' });
        d.createObjectStore('measurements', { keyPath: 'id' }).createIndex('loc_t', ['loc', 't']);
        d.createObjectStore('photos', { keyPath: 'id' });
        d.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () {
        db = req.result;
        db.onversionchange = function () { db.close(); };
        resolve();
      };
    }).then(function () {
      return migrate(old || { locations: readOld('kd-locations'), log: readOld('kd-log') });
    });
  }

  function getAll(store) {
    return transact([store], 'readonly', function (tx, set) {
      tx.objectStore(store).getAll().onsuccess = function (e) { set(e.target.result); };
    });
  }

  function fullName(base, sub) { return sub ? base + ' ' + sub : base; }
  function building(name, sub) { return sub ? name.slice(0, -sub.length - 1) : name; }

  // { nama: { method, values, sub? } }
  function locations() {
    return getAll('locations').then(function (rows) {
      var o = Object.create(null);
      rows.forEach(function (r) {
        o[r.name] = { method: r.method, values: r.values };
        if (r.sub) o[r.name].sub = r.sub;
        if (r.units) o[r.name].units = r.units;
        if (r.sharedH1) o[r.name].sharedH1 = true;
        if (r.table) o[r.name].table = r.table;
        if (r.tool) o[r.name].tool = r.tool;
      });
      return o;
    });
  }

  // terlama -> terbaru
  function measurements() {
    return getAll('measurements').then(function (rows) {
      return rows.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : 0; });
    });
  }

  function photos() { return getAll('photos'); }

  function count() {
    return transact(['measurements'], 'readonly', function (tx, set) {
      tx.objectStore('measurements').count().onsuccess = function (e) { set(e.target.result); };
    });
  }

  // pengukuran terakhir di satu lokasi ('' = hitung cepat); method boleh kosong
  function last(loc, method) {
    return transact(['measurements'], 'readonly', function (tx, set) {
      var range = root.IDBKeyRange.bound([loc, ''], [loc, '\uffff']);
      tx.objectStore('measurements').index('loc_t').openCursor(range, 'prev').onsuccess = function (e) {
        var c = e.target.result;
        if (!c) return;
        if (!method || c.value.m === method) set(c.value); else c.continue();
      };
    });
  }

  // base: nama bangunan; loc.sub: kode sub-lokasi; oldName: nama lengkap sebelum diubah.
  // loc.subs (hanya lokasi baru): beberapa kode sekaligus dengan isi yang sama; semua tersimpan atau tidak sama sekali.
  // Riwayat pengukuran ikut ke nama baru. Nama bangunan diganti untuk semua sub-lokasinya.
  // loc.sharedH1 (bila diisi) berlaku untuk seluruh bangunan.
  // loc.newTable (bila diisi): tabel h–Q baru, disimpan bersama lokasinya; loc.table = id-nya.
  // Hasil false bila nama sudah dipakai lokasi lain.
  function saveLocation(base, loc, oldName) {
    return transact(['locations', 'measurements', 'meta'], 'readwrite', function (tx, set) {
      var ls = tx.objectStore('locations'), log = tx.objectStore('measurements');
      function make(from, to, code) {
        var sub = code === undefined ? from.sub : code;
        var row = { name: fullName(base, sub), method: from.method, values: from.values };
        if (sub) row.sub = sub;
        if (from.units && Object.keys(from.units).length) row.units = from.units;
        setShared(row, loc.sharedH1 === undefined ? from.sharedH1 : loc.sharedH1);
        if (from.table) row.table = from.table;
        if (from.tool) row.tool = from.tool;
        return { from: to, row: row };
      }
      function setShared(row, on) { if (on) row.sharedH1 = true; else delete row.sharedH1; }
      ls.getAll().onsuccess = function (e) {
        var rows = e.target.result;
        var old = oldName ? rows.filter(function (r) { return r.name === oldName; })[0] : null;
        var oldBase = old ? building(oldName, old.sub) : base;
        var moves = loc.subs && !old ? loc.subs.map(function (code) { return make(loc, null, code); }) : [make(loc, old ? oldName : null)];
        if (oldBase !== base) {
          rows.forEach(function (r) { if (r !== old && building(r.name, r.sub) === oldBase) moves.push(make(r, r.name)); });
        }
        var froms = moves.map(function (m) { return m.from; }), names = moves.map(function (m) { return m.row.name; });
        var taken = names.some(function (n, i) { return names.indexOf(n) !== i; }) ||
          rows.some(function (r) { return froms.indexOf(r.name) < 0 && names.indexOf(r.name) >= 0; });
        if (taken) return set(false);
        set(true);
        if (loc.newTable) putTable(tx, loc.newTable);
        moves.forEach(function (m) { if (m.from) ls.delete(m.from); });
        moves.forEach(function (m) { ls.put(m.row); });
        if (loc.sharedH1 !== undefined) rows.forEach(function (r) {
          if (froms.indexOf(r.name) >= 0 || building(r.name, r.sub) !== base) return;
          setShared(r, loc.sharedH1);
          ls.put(r);
        });
        if (oldBase !== base) {
          changePins(tx, function (list) {
            return list.map(function (n) { return n === oldBase ? base : n; }).filter(function (n, i, a) { return a.indexOf(n) === i; });
          });
        }
        // semua catatan dibaca dulu, baru ditulis, supaya nama yang bertukar tidak tercampur
        var renamed = moves.filter(function (m) { return m.from && m.from !== m.row.name; }), left = renamed.length, changed = [];
        renamed.forEach(function (m) {
          log.index('loc_t').getAll(root.IDBKeyRange.bound([m.from, ''], [m.from, '\uffff'])).onsuccess = function (ev) {
            ev.target.result.forEach(function (r) { r.loc = m.row.name; changed.push(r); });
            if (!--left) changed.forEach(function (r) { log.put(r); });
          };
        });
      };
    });
  }

  function write(store, action) {
    return transact([store], 'readwrite', function (tx) { action(tx.objectStore(store)); });
  }
  function removeLocation(name) {
    return transact(['locations', 'meta'], 'readwrite', function (tx) {
      var ls = tx.objectStore('locations');
      ls.getAll().onsuccess = function (e) {
        var base = name, others = [];
        e.target.result.forEach(function (r) {
          if (r.name === name) base = building(name, r.sub); else others.push(building(r.name, r.sub));
        });
        ls.delete(name);
        if (others.indexOf(base) < 0) changePins(tx, function (list) { return list.filter(function (n) { return n !== base; }); });
      };
    });
  }

  // bangunan yang disematkan di atas beranda, menurut urutan pengguna
  function pins() {
    return transact(['meta'], 'readonly', function (tx, set) {
      tx.objectStore('meta').get('pins').onsuccess = function (e) { set(e.target.result ? e.target.result.v : []); };
    });
  }
  function savePins(list) { return write('meta', function (s) { s.put({ k: 'pins', v: list }); }); }
  function changePins(tx, change) {
    var s = tx.objectStore('meta');
    s.get('pins').onsuccess = function (e) { if (e.target.result) s.put({ k: 'pins', v: change(e.target.result.v) }); };
  }

  // setelan aplikasi di ponsel ini: { gap: jeda waktu ukur (menit), by: nama pengamat, uji: tujuan usul perbaikan }. Tidak ikut cadangan
  function settings() {
    return transact(['meta'], 'readonly', function (tx, set) {
      tx.objectStore('meta').get('settings').onsuccess = function (e) {
        var v = e.target.result ? e.target.result.v : {};
        set({ gap: v.gap || GAP, by: v.by || '', uji: v.uji || '' });
      };
    });
  }
  function saveSettings(v) { return write('meta', function (s) { s.put({ k: 'settings', v: v }); }); }

  // usul perbaikan (Mode uji) yang belum terkirim; tidak ikut cadangan
  function reports() {
    return transact(['meta'], 'readonly', function (tx, set) {
      tx.objectStore('meta').getAll(root.IDBKeyRange.bound('usul:', 'usul:\uffff')).onsuccess = function (e) {
        set(e.target.result.map(function (r) { return r.v; }));
      };
    });
  }
  function saveReport(v) { return write('meta', function (s) { s.put({ k: 'usul:' + v.id, v: v }); }); }
  function removeReport(id) { return write('meta', function (s) { s.delete('usul:' + id); }); }

  // metode buatan pengguna, semua versi yang tersimpan
  function ownMethods() {
    return transact(['meta'], 'readonly', function (tx, set) {
      tx.objectStore('meta').getAll(root.IDBKeyRange.bound('method:', 'method:\uffff')).onsuccess = function (e) {
        set(e.target.result.map(function (r) { return r.v; }));
      };
    });
  }
  function methodRange(id) { return root.IDBKeyRange.bound('method:' + id + '@', 'method:' + id + '@\uffff'); }
  // only = true: versi lain dengan id yang sama dihapus
  function saveMethod(v, only) {
    return write('meta', function (s) {
      if (only) s.delete(methodRange(v.id));
      s.put({ k: 'method:' + v.id + '@' + v.ver, v: v });
    });
  }
  // semua tabel h–Q yang tersimpan, menurut id
  function tables() {
    return transact(['meta'], 'readonly', function (tx, set) {
      tx.objectStore('meta').getAll(root.IDBKeyRange.bound('tabel:', 'tabel:\uffff')).onsuccess = function (e) {
        var o = Object.create(null);
        e.target.result.forEach(function (r) { o[r.v.id] = r.v; });
        set(o);
      };
    });
  }
  // alat ukur arus, menurut nama
  function tools() {
    return transact(['meta'], 'readonly', function (tx, set) {
      tx.objectStore('meta').getAll(toolRange()).onsuccess = function (e) {
        set(e.target.result.map(function (r) { return r.v; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'id', { numeric: true }); }));
      };
    });
  }
  function toolRange() { return root.IDBKeyRange.bound('alat:', 'alat:\uffff'); }
  function saveTool(v) { return write('meta', function (s) { s.put({ k: 'alat:' + v.id, v: v }); }); }
  function removeTool(id) { return write('meta', function (s) { s.delete('alat:' + id); }); }
  function putTable(tx, table) { tx.objectStore('meta').put({ k: 'tabel:' + table.id, v: table }); }
  function removeMethod(id) { return write('meta', function (s) { s.delete(methodRange(id)); }); }

  function addMeasurement(row) { return write('measurements', function (s) { s.add(row); }); }
  function removeMeasurement(id) { return write('measurements', function (s) { s.delete(id); }); }
  // mengganti isi catatan yang sudah ada; gagal bila catatan itu sudah dihapus
  function updateMeasurement(row) {
    return transact(['measurements'], 'readwrite', function (tx, set, stop) {
      var s = tx.objectStore('measurements');
      s.count(row.id).onsuccess = function (e) {
        if (e.target.result) s.put(row); else stop(new Error('Catatan sudah dihapus.'));
      };
    });
  }
  function clearMeasurements() { return write('measurements', function (s) { s.clear(); }); }

  // data: { locations: [{name,...}], measurements: [...], photos: [...], own?: [{ id, ver, text, hidden? }], tables?: [{ id, h, h2?, q }], tools?: [alat] }
  // replace = true: isi lama diganti seluruhnya; false: hanya menambah yang belum ada
  // metode sendiri yang tidak ada di data tidak pernah dihapus
  function importData(data, replace) {
    return transact(DATA.concat('meta'), 'readwrite', function (tx) {
      var meta = tx.objectStore('meta'), own = data.own || [];
      (data.tables || []).forEach(function (t) { putTable(tx, t); }); // id yang sama selalu berisi sama
      if (replace) meta.delete(toolRange());
      (data.tools || []).forEach(function (t) {
        var key = 'alat:' + t.id;
        meta.count(key).onsuccess = function (e) { if (!e.target.result) meta.put({ k: key, v: t }); };
      });
      if (replace) own.forEach(function (v) { meta.delete(methodRange(v.id)); });
      own.forEach(function (v) {
        var key = 'method:' + v.id + '@' + v.ver;
        meta.count(key).onsuccess = function (e) { if (!e.target.result) meta.put({ k: key, v: v }); };
      });
      DATA.forEach(function (name) {
        var s = tx.objectStore(name);
        if (replace) s.clear();
        data[name].forEach(function (row) {
          s.count(row[s.keyPath]).onsuccess = function (e) { if (!e.target.result) s.put(row); };
        });
      });
    });
  }
  function putLocations(rows) { return write('locations', function (s) { rows.forEach(function (r) { s.put(r); }); }); }

  root.KDStore = {
    settings: settings, saveSettings: saveSettings, open: open, newId: newId, fullName: fullName, building: building, locations: locations, measurements: measurements, photos: photos, count: count, last: last,
    reports: reports, saveReport: saveReport, removeReport: removeReport,
    saveLocation: saveLocation, removeLocation: removeLocation, pins: pins, savePins: savePins,
    tools: tools, saveTool: saveTool, removeTool: removeTool, tables: tables, ownMethods: ownMethods, saveMethod: saveMethod, removeMethod: removeMethod,
    addMeasurement: addMeasurement, removeMeasurement: removeMeasurement, updateMeasurement: updateMeasurement, clearMeasurements: clearMeasurements,
    importData: importData, putLocations: putLocations,
    close: function () { db.close(); }
  };
})(self);
