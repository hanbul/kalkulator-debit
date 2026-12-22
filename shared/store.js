// Penyimpanan data di ponsel (IndexedDB): lokasi, pengukuran, foto. Tanpa DOM.
//
// locations:    { name, method, values }
//   values = dimensi + koreksi peilschaal (h1_nol, h1_miring, h2_nol, h2_miring; tidak ada = 0)
//     + batas wajar bacaan (h1_min, h1_max; tidak ada = 0 dan 100)
// measurements: { id, t, loc, m, ver, in, Q, ls, note, warn, read, photo, recalc?, edited? }
//   t = waktu ISO (UTC); loc = '' untuk hitung cepat; ver = versi metode;
//   in = bacaan + dimensi menurut nama, dan koreksi peilschaal bila bukan 0; read = cara baca; photo = id foto atau null;
//   recalc = Q hasil hitung ulang (l/s), hanya bila berbeda saat impor;
//   edited = waktu terakhir catatan diubah, hanya bila pernah diubah
// photos:       { id, type, blob } — disiapkan untuk fase 6
// meta:         { k, v } — 'migrated': data lama sudah dipindah; 'pins': nama lokasi yang disematkan, berurutan
(function (root) {
  'use strict';

  var DATA = ['locations', 'measurements', 'photos'];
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

  // { nama: { method, values } }
  function locations() {
    return getAll('locations').then(function (rows) {
      var o = Object.create(null);
      rows.forEach(function (r) { o[r.name] = { method: r.method, values: r.values }; });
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

  // oldName: nama sebelum diubah; riwayat pengukurannya ikut ke nama baru.
  // Hasil false bila nama sudah dipakai lokasi lain.
  function saveLocation(name, loc, oldName) {
    return transact(['locations', 'measurements', 'meta'], 'readwrite', function (tx, set) {
      var ls = tx.objectStore('locations');
      ls.get(name).onsuccess = function (e) {
        if (e.target.result && name !== oldName) return set(false);
        set(true);
        ls.put({ name: name, method: loc.method, values: loc.values });
        if (!oldName || oldName === name) return;
        ls.delete(oldName);
        changePins(tx, function (list) { return list.map(function (n) { return n === oldName ? name : n; }); });
        var range = root.IDBKeyRange.bound([oldName, ''], [oldName, '\uffff']);
        tx.objectStore('measurements').index('loc_t').openCursor(range).onsuccess = function (ev) {
          var c = ev.target.result;
          if (!c) return;
          var row = c.value;
          row.loc = name;
          c.update(row);
          c.continue();
        };
      };
    });
  }

  function write(store, action) {
    return transact([store], 'readwrite', function (tx) { action(tx.objectStore(store)); });
  }
  function removeLocation(name) {
    return transact(['locations', 'meta'], 'readwrite', function (tx) {
      tx.objectStore('locations').delete(name);
      changePins(tx, function (list) { return list.filter(function (n) { return n !== name; }); });
    });
  }

  // lokasi yang disematkan di atas beranda, menurut urutan pengguna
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

  // data: { locations: [{name,...}], measurements: [...], photos: [...] }
  // replace = true: isi lama diganti seluruhnya; false: hanya menambah yang belum ada
  function importData(data, replace) {
    return transact(DATA, 'readwrite', function (tx) {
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
    open: open, newId: newId, locations: locations, measurements: measurements, photos: photos, count: count, last: last,
    saveLocation: saveLocation, removeLocation: removeLocation, pins: pins, savePins: savePins,
    addMeasurement: addMeasurement, removeMeasurement: removeMeasurement, updateMeasurement: updateMeasurement, clearMeasurements: clearMeasurements,
    importData: importData, putLocations: putLocations,
    close: function () { db.close(); }
  };
})(self);
