// Berkas ekspor: CSV, Excel (.xlsx), dan cadangan (.zip). Tanpa DOM, tanpa pustaka luar.
// `methods` = { id: metode } dari berkas YAML; dipakai untuk satuan parameter.
// Format: satu tabel pengukuran, parameter menjelaskan dirinya sendiri (h1_cm=100|cc=0.61).
(function (root) {
  'use strict';

  var LOG_HEADER = ['waktu', 'lokasi', 'metode', 'parameter', 'Q (l/s)', 'cara_baca', 'foto', 'keterangan'];
  var LOC_HEADER = ['lokasi', 'metode', 'parameter'];

  function utf8(text) { return new TextEncoder().encode(text); }

  // ----- isi tabel
  function methodVars(method) {
    return method ? method.variables.dynamic.concat(method.variables.static) : [];
  }
  function paramName(v) { return v.unit ? v.id + '_' + v.unit : v.id; }

  // teks angka bertitik yang rapi: ".5" -> "0.5", "5." -> "5"
  function plain(v) { return String(v).replace(/^(-?)\./, function (_, s) { return s + '0.'; }).replace(/\.$/, ''); }

  function packParams(method, values) {
    var names = {};
    methodVars(method).forEach(function (v) { names[v.id] = paramName(v); });
    return Object.keys(values).map(function (id) { return (names[id] || id) + '=' + plain(values[id]); }).join('|');
  }

  // waktu setempat: "2026-12-22 14:05:33"
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function localDay(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function localTime(d) { return localDay(d) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }

  function photoFile(id) { return id ? 'foto/' + id + '.jpg' : ''; }

  // keterangan: kondisi aliran, peringatan, dan hasil hitung ulang yang berbeda
  function remarks(r) {
    var list = (r.note ? [r.note] : []).concat(r.warn || []);
    if (r.recalc !== undefined) list.push(recalcText(r));
    return list.join(' | ');
  }
  function recalcText(r) {
    return r.recalc === null ? 'Q tidak cocok: hitung ulang tidak memberi hasil'
      : 'Q tidak cocok: hitung ulang ' + r.recalc.toFixed(2).replace('.', ',') + ' l/s';
  }

  // Q tetap angka dan waktu tetap Date; penulis CSV/Excel yang mengubah bentuknya
  function logRow(r, methods) {
    return [new Date(r.t), r.loc, r.m + '@' + r.ver, packParams(methods[r.m], r.in), r.ls, r.read, photoFile(r.photo), remarks(r)];
  }

  // ----- CSV: pemisah kolom ";", desimal selalu titik, tanpa pemisah ribuan
  function csvCell(v) {
    if (v instanceof Date) return localTime(v);
    if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : '';
    v = String(v === null || v === undefined ? '' : v);
    return /[;"\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function csv(header, rows) {
    // BOM agar Excel membaca UTF-8
    return '\ufeff' + [header].concat(rows).map(function (r) { return r.map(csvCell).join(';'); }).join('\r\n') + '\r\n';
  }
  function logCsv(rows, methods) {
    return csv(LOG_HEADER, rows.map(function (r) { return logRow(r, methods); }));
  }
  function locationsCsv(locs, methods) {
    return csv(LOC_HEADER, Object.keys(locs).map(function (name) {
      var l = locs[name], m = methods[l.method];
      return [name, m ? l.method + '@' + m.version : l.method, packParams(m, l.values)];
    }));
  }

  // ----- ZIP tanpa pemampatan
  var CRC = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    CRC[n] = c >>> 0;
  }
  function crc32(bytes) {
    var x = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) x = CRC[(x ^ bytes[i]) & 255] ^ (x >>> 8);
    return (x ^ 0xFFFFFFFF) >>> 0;
  }

  // files: [{ name, data: teks | Uint8Array }] -> Blob
  function zip(files, type) {
    if (files.length > 65535) throw new Error('Terlalu banyak berkas untuk satu cadangan.');
    var now = new Date(), parts = [], central = [], offset = 0, centralSize = 0;
    var time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
    var date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
    files.forEach(function (f) {
      var name = utf8(f.name), data = typeof f.data === 'string' ? utf8(f.data) : f.data, crc = crc32(data);
      // bagian yang sama di kepala berkas dan di daftar isi
      function common(v, at) {
        v.setUint16(at, 20, true);
        v.setUint16(at + 2, 0x0800, true); // nama berkas UTF-8
        v.setUint16(at + 6, time, true);
        v.setUint16(at + 8, date, true);
        v.setUint32(at + 10, crc, true);
        v.setUint32(at + 14, data.length, true);
        v.setUint32(at + 18, data.length, true);
        v.setUint16(at + 22, name.length, true);
      }
      var head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true);
      common(head, 4);
      parts.push(head.buffer, name, data);

      var dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      common(dir, 6);
      dir.setUint32(42, offset, true);
      central.push(dir.buffer, name);
      offset += 30 + name.length + data.length;
      centralSize += 46 + name.length;
    });
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end.buffer]), { type: type || 'application/zip' });
  }

  // ----- Excel: satu lembar, angka dan tanggal asli
  function xml(v) {
    return String(v).replace(/[^\t\n\r\u0020-\ufffd]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // tanggal Excel = jumlah hari sejak 30-12-1899, waktu setempat
  function excelDate(d) {
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 86400000 + 25569;
  }
  function xlsx(sheetName, header, rows, widths) {
    var NS = 'http://schemas.openxmlformats.org/', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    function text(ref, v, style) {
      return '<c r="' + ref + '" t="inlineStr"' + (style ? ' s="' + style + '"' : '') + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
    }
    function cell(v, ref) {
      if (v instanceof Date) return '<c r="' + ref + '" s="2"><v>' + excelDate(v) + '</v></c>';
      if (typeof v === 'number') return Number.isFinite(v) ? '<c r="' + ref + '" s="3"><v>' + v + '</v></c>' : '';
      return v === '' || v === null || v === undefined ? '' : text(ref, v);
    }
    function col(i) { return String.fromCharCode(65 + i); } // cukup sampai kolom Z
    var lines = ['<row r="1">' + header.map(function (h, i) { return text(col(i) + 1, h, 1); }).join('') + '</row>'];
    rows.forEach(function (r, y) {
      lines.push('<row r="' + (y + 2) + '">' + r.map(function (v, i) { return cell(v, col(i) + (y + 2)); }).join('') + '</row>');
    });
    var sheet = HEAD + '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols>' + widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>' +
      '<sheetData>' + lines.join('') + '</sheetData>' +
      '<autoFilter ref="A1:' + col(header.length - 1) + (rows.length + 1) + '"/></worksheet>';
    var REL = NS + 'officeDocument/2006/relationships', PKG = NS + 'package/2006/', CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    return zip([
      { name: '[Content_Types].xml', data: HEAD + '<Types xmlns="' + PKG + 'content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="' + CT + 'sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + CT + 'worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="' + CT + 'styles+xml"/></Types>' },
      { name: '_rels/.rels', data: HEAD + '<Relationships xmlns="' + PKG + 'relationships">' +
        '<Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: HEAD + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + REL + '">' +
        '<sheets><sheet name="' + xml(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: HEAD + '<Relationships xmlns="' + PKG + 'relationships">' +
        '<Relationship Id="rId1" Type="' + REL + '/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="' + REL + '/styles" Target="styles.xml"/></Relationships>' },
      // gaya: 0 biasa, 1 judul tebal, 2 tanggal + jam, 3 angka dua desimal
      { name: 'xl/styles.xml', data: HEAD + '<styleSheet xmlns="' + NS + 'spreadsheetml/2006/main">' +
        '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/></numFmts>' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', data: sheet }
    ], CT + 'sheet');
  }
  function logXlsx(rows, methods) {
    return xlsx('Pengukuran', LOG_HEADER, rows.map(function (r) { return logRow(r, methods); }), [20, 20, 20, 50, 12, 11, 14, 60]);
  }

  // ----- cadangan lengkap: data.json (untuk dipulihkan) + CSV (untuk dibaca)
  // options: { from, to: "2026-12-22" atau '' (termasuk hari itu), noPhotos }
  function backup(data, methods, options) {
    var rows = data.measurements.filter(function (r) {
      var day = localDay(new Date(r.t));
      return (!options.from || day >= options.from) && (!options.to || day <= options.to);
    });
    var used = {};
    rows.forEach(function (r) { if (r.photo) used[r.photo] = true; });
    var photos = options.noPhotos ? [] : data.photos.filter(function (p) { return used[p.id]; });
    return Promise.all(photos.map(function (p) { return new Response(p.blob).arrayBuffer(); })).then(function (blobs) {
      var json = {
        format: 'kalkulator-debit', version: 1, created: new Date().toISOString(),
        from: options.from || '', to: options.to || '',
        locations: Object.keys(data.locations).map(function (name) {
          return { name: name, method: data.locations[name].method, values: data.locations[name].values };
        }),
        measurements: rows,
        photos: photos.map(function (p) { return { id: p.id, type: p.type, file: photoFile(p.id) }; })
      };
      return zip([
        { name: 'data.json', data: JSON.stringify(json, null, 1) },
        { name: 'pengukuran.csv', data: logCsv(rows, methods) },
        { name: 'lokasi.csv', data: locationsCsv(data.locations, methods) }
      ].concat(photos.map(function (p, i) { return { name: photoFile(p.id), data: new Uint8Array(blobs[i]) }; })));
    });
  }

  root.KDFiles = {
    localDay: localDay, methodVars: methodVars, recalcText: recalcText,
    logCsv: logCsv, locationsCsv: locationsCsv, logXlsx: logXlsx, zip: zip, crc32: crc32, backup: backup
  };
})(self);
