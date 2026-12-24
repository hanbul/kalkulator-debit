// Pemeriksa berkas metode buatan pengguna (YAML, format v1). Tanpa DOM, tanpa eval().
// Butuh js-yaml, formula.js, dan engine.js.
//
// parse(teks) -> { method, problems: [teks], examples: [{ inputs, want, got }] }
//   method   = siap dipakai engine; null bila berkas tidak bisa dibaca sama sekali
//   problems = kosong bila berkas boleh diimpor
// Metode bawaan aplikasi tidak lewat sini.
(function (root) {
  'use strict';

  var MAX_TEXT = 100000, MAX_PARTS = 20000, TOLERANCE = 0.01;
  var FUNCTIONS = ['sqrt', 'exp', 'ln', 'abs', 'tan', 'min', 'max', 'isfinite'];
  // dipakai aplikasi sendiri atau bawaan JavaScript
  var RESERVED = FUNCTIONS.concat(['and', 'or', 'not', 'ok', 'warning', 'warnings', 'invalid', 'message', 'litersPerSecond'],
    Object.getOwnPropertyNames(Object.prototype));
  var OUTSIDE = ['error', 'warn', 'clamp'];
  var POINT = ' Pakai titik untuk desimal (0.85), bukan koma.';

  function isObject(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function isNumber(n) { return typeof n === 'number' && Number.isFinite(n); }
  function show(n) { return String(parseFloat(n.toPrecision(6))).replace('.', ','); }

  // "1.10" lebih baru dari "1.9"
  function compareVersion(a, b) {
    a = a.split('.');
    b = b.split('.');
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var d = (Number(a[i]) || 0) - (Number(b[i]) || 0);
      if (d) return d;
    }
    return 0;
  }

  // penanda YAML (&a, *a) bisa membuat isi kecil mengembang tanpa batas
  function tooBig(data) {
    var stack = [data], n = 0;
    while (stack.length) {
      var o = stack.pop();
      if (++n > MAX_PARTS) return true;
      if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { stack.push(o[k]); });
    }
    return false;
  }

  function parse(text) {
    function broken(message) { return { method: null, problems: [message], examples: [] }; }
    if (text.length > MAX_TEXT) return broken('Berkas terlalu besar (paling banyak 100 KB).');
    var data;
    try { data = root.jsyaml.load(text, { schema: root.jsyaml.CORE_SCHEMA }); } catch (e) {
      var line = e.mark ? 'Baris ' + (e.mark.line + 1) : 'Berkas';
      if (/duplicated mapping key/.test(e.reason)) return broken(line + ': nama yang sama tertulis dua kali.');
      return broken(line + ' tidak bisa dibaca sebagai YAML. Periksa spasi di awal baris, tanda kutip, tanda kurung, dan titik dua.');
    }
    if (!isObject(data)) return broken('Ini bukan berkas metode. Unduh contoh berkas untuk melihat bentuknya.');
    if (tooBig(data)) return broken('Isi berkas terlalu banyak.');
    if (data.schema !== undefined && isNumber(data.schema) && data.schema > 1) {
      return broken('Berkas ini dibuat untuk aplikasi yang lebih baru. Perbarui aplikasi dulu.');
    }
    return check(data);
  }

  function check(data) {
    var problems = [], examples = [];
    function bad(message) { if (problems.indexOf(message) < 0) problems.push(message); }

    // hanya bagian yang dikenal; koma desimal di dalam { } terbaca sebagai nama baru: { default: 0,6 }
    function onlyKeys(o, allowed, where) {
      Object.keys(o).forEach(function (k) {
        if (allowed.indexOf(k) >= 0) return;
        if (k === 'info_html') return bad('"info_html" hanya untuk metode bawaan aplikasi. Hapus bagian itu, pakai "description".');
        bad(where + ': bagian "' + k + '" tidak dikenal.' + (/^\d+$/.test(k) ? POINT : ''));
      });
    }
    function readText(o, key, where, max, required) {
      var v = o[key];
      if (v === undefined || v === null || v === '') {
        if (required) bad(where + ': "' + key + '" belum diisi.');
        return '';
      }
      if (typeof v !== 'string') { bad(where + ': "' + key + '" harus berupa teks. Beri tanda kutip.'); return ''; }
      if (v.length > max) bad(where + ': "' + key + '" terlalu panjang (paling banyak ' + max + ' huruf).');
      return v.trim();
    }
    function readList(v, where) {
      if (Array.isArray(v) && v.length) return v;
      bad(where + ' harus berupa daftar dan tidak boleh kosong.');
      return [];
    }
    function goodName(id, where) {
      if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,29}$/.test(id)) {
        bad(where + ': nama "' + id + '" tidak bisa dipakai. Mulai dengan huruf; hanya huruf, angka, dan garis bawah.');
        return false;
      }
      if (RESERVED.indexOf(id) >= 0 || /^h[12]_(nol|miring|min|max)$/.test(id)) {
        bad(where + ': nama "' + id + '" sudah dipakai aplikasi. Pakai nama lain.');
        return false;
      }
      return true;
    }

    onlyKeys(data, ['schema', 'id', 'version', 'name', 'author', 'license', 'category', 'description', 'reference',
      'constants', 'messages', 'variables', 'compute', 'output', 'display', 'examples'], 'Berkas');
    if (data.schema !== 1) bad('Tulis "schema: 1" di awal berkas.');

    // ----- identitas
    var id = readText(data, 'id', 'Berkas', 60, true);
    if (id && !/^sendiri-[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) {
      bad('"id" harus diawali "sendiri-", lalu huruf kecil, angka, atau tanda hubung. Contoh: sendiri-ambang-tajam.');
    }
    var version = data.version;
    if (typeof version !== 'string' || !/^\d{1,4}(\.\d{1,4}){0,2}$/.test(version)) {
      bad('"version" harus berupa angka di dalam tanda kutip. Contoh: version: "1.0".');
      version = '';
    }
    var method = {
      id: id, version: version, own: true,
      name: readText(data, 'name', 'Berkas', 60, true),
      author: readText(data, 'author', 'Berkas', 100),
      description: readText(data, 'description', 'Berkas', 5000),
      reference: readText(data, 'reference', 'Berkas', 1000),
      constants: {}, variables: { dynamic: [], static: [] }, compute: [], output: {}, display: {}
    };
    readText(data, 'license', 'Berkas', 100);
    readText(data, 'category', 'Berkas', 100);

    if (data.messages !== undefined) {
      if (isObject(data.messages)) {
        onlyKeys(data.messages, ['nan'], 'messages');
        method.messages = { nan: readText(data.messages, 'nan', 'messages', 300) };
      } else bad('"messages" tidak benar.');
    }

    // ----- konstanta dan isian
    var known = Object.create(null); // nama yang sudah punya nilai pada langkah ini
    if (data.constants !== undefined && data.constants !== null) {
      if (!isObject(data.constants)) bad('"constants" harus berisi nama dan angka. Contoh: C: 1.84');
      else Object.keys(data.constants).forEach(function (k) {
        if (!goodName(k, 'constants')) return;
        known[k] = true;
        if (isNumber(data.constants[k])) method.constants[k] = data.constants[k];
        else bad('constants: "' + k + '" harus berupa angka.' + POINT);
      });
    }

    var inputs = [], columns = [];
    function readVar(v, kind, i) {
      var where = 'variables, ' + kind + ' ke-' + (i + 1);
      if (!isObject(v)) return bad(where + ' tidak benar. Contoh: { id: h1, label: "Tinggi air", unit: cm, divide: 100 }');
      onlyKeys(v, ['id', 'label', 'unit', 'divide', 'default'], where);
      if (v.id === 'h0') return bad('Nama "h0" tidak perlu ditulis: titik nol peilschaal sudah diatur aplikasi di setiap lokasi, dan sudah dikurangkan dari h1.');
      if (!goodName(v.id, where)) return;
      if (known[v.id]) return bad('Nama "' + v.id + '" dipakai dua kali.');
      if (v.id === 'Q') return bad('Nama "Q" hanya untuk hasil debit.');
      known[v.id] = true;
      where = 'Isian "' + v.id + '"';
      var out = { id: v.id, label: readText(v, 'label', where, 80, true), unit: readText(v, 'unit', where, 12) };
      if (/[|=;"\r\n]/.test(out.unit)) bad(where + ': "unit" tidak boleh berisi tanda | = ; atau kutip.');
      if (v.id === 'h1' || v.id === 'h2') {
        if (kind !== 'dynamic') bad('"' + v.id + '" adalah bacaan tinggi air, jadi harus di "dynamic".');
        if (out.unit !== 'cm') bad('"' + v.id + '" harus memakai cm (unit: cm, divide: 100), karena koreksi peilschaal dihitung dalam cm.');
      }
      if (out.unit === 'm') bad(where + ': tulis dalam cm (unit: cm, divide: 100). Di lokasi, isiannya tetap bisa ditampilkan dalam m.');
      ['divide', 'default'].forEach(function (k) {
        if (v[k] === undefined || v[k] === null) return;
        if (isNumber(v[k])) out[k] = v[k]; else bad(where + ': "' + k + '" harus berupa angka.' + POINT);
      });
      if (out.divide !== undefined && out.divide <= 0) bad(where + ': "divide" harus lebih besar dari 0.');
      var column = out.unit ? out.id + '_' + out.unit : out.id; // nama di CSV
      if (columns.indexOf(column) >= 0) bad(where + ': namanya di CSV (' + column + ') sama dengan isian lain.');
      columns.push(column);
      inputs.push(v.id);
      method.variables[kind].push(out);
    }
    if (!isObject(data.variables)) bad('"variables" belum diisi.');
    else {
      onlyKeys(data.variables, ['dynamic', 'static'], 'variables');
      readList(data.variables.dynamic, 'variables: "dynamic" (dibaca setiap mengukur)').forEach(function (v, i) { readVar(v, 'dynamic', i); });
      if (data.variables.static !== undefined && data.variables.static !== null) {
        readList(data.variables.static, 'variables: "static" (tetap per lokasi)').forEach(function (v, i) { readVar(v, 'static', i); });
      }
    }

    // ----- rumus: ditulis benar, dan semua namanya sudah dikenal
    function readFormula(src, where) {
      if (isNumber(src)) src = String(src);
      if (typeof src !== 'string' || !src.trim()) { bad(where + ': rumus belum diisi.'); return '0'; }
      if (src.length > 1000) { bad(where + ': rumus terlalu panjang. Pecah menjadi beberapa langkah.'); return '0'; }
      try {
        (function walk(node) {
          if (node.op === 'var' && !known[node.name]) {
            bad(where + ': nama "' + node.name + '" tidak dikenal. Tulis dulu di variables, constants, atau langkah sebelumnya.');
          }
          (node.args || [node.a, node.b]).forEach(function (n) { if (n) walk(n); });
        })(root.Formula.parse(src));
      } catch (e) { bad(where + ': ' + e.message + (/,/.test(src) ? POINT : '')); }
      return src;
    }
    function readInvalid(v, where) {
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v)) { bad(where + ': "invalid" harus berupa daftar. Contoh: [h1]'); return []; }
      return v.filter(function (n) {
        if (inputs.indexOf(n) >= 0) return true;
        bad(where + ': "invalid" berisi "' + n + '", yang bukan nama isian.');
      });
    }
    function readNumbers(v, where, length) {
      if (!Array.isArray(v)) { bad(where + ' harus berupa daftar angka.'); return []; }
      // [0,850] terbaca sebagai dua angka, 0 dan 850
      if (length !== undefined && v.length !== length) bad(where + ': ada ' + v.length + ' angka, seharusnya ' + length + '.' + POINT);
      if (!v.every(isNumber)) bad(where + ': ada isi yang bukan angka.' + POINT);
      return v;
    }
    function rising(v, where) {
      if (v.length < 2) bad(where + ': paling sedikit 2 angka.');
      for (var i = 1; i < v.length; i++) {
        if (v[i] <= v[i - 1]) return bad(where + ': harus urut dari kecil ke besar tanpa angka yang sama (' + show(v[i - 1]) + ' lalu ' + show(v[i]) + ').' + POINT);
      }
    }
    function readTable(t, where, flat) {
      if (!isObject(t)) { bad(where + ' tidak benar.'); return null; }
      onlyKeys(t, (flat ? ['x', 'points'] : ['x', 'y', 'xs', 'ys', 'values']).concat('outside', 'invalid', 'message'), where);
      var out = { x: readFormula(t.x, where + ', x'), outside: t.outside, invalid: readInvalid(t.invalid, where) };
      var message = readText(t, 'message', where, 300);
      if (message) out.message = message;
      if (OUTSIDE.indexOf(t.outside) < 0) {
        bad(where + ': tulis "outside" (bila nilainya di luar tabel): error = tidak ada hasil, warn = pakai nilai tepi dengan peringatan, clamp = pakai nilai tepi tanpa peringatan.');
      }
      if (flat) {
        out.points = readList(t.points, where + ', points').map(function (p, i) { return readNumbers(p, where + ' baris ' + (i + 1), 2); });
        rising(out.points.map(function (p) { return p[0]; }), where + ', kolom x');
      } else {
        out.y = readFormula(t.y, where + ', y');
        out.xs = readNumbers(t.xs, where + ', xs');
        out.ys = readNumbers(t.ys, where + ', ys');
        rising(out.xs, where + ', xs');
        rising(out.ys, where + ', ys');
        out.values = readList(t.values, where + ', values').map(function (r, i) { return readNumbers(r, where + ' baris ' + (i + 1), out.xs.length); });
        if (out.values.length !== out.ys.length) bad(where + ': ada ' + out.values.length + ' baris values, seharusnya ' + out.ys.length + ' (sama dengan ys).');
      }
      return out;
    }

    // ----- langkah hitung
    var KINDS = ['check', 'finish', 'formula', 'cases', 'table', 'table2d'], hasQ = false;
    function readStep(s, i) {
      var where = 'Langkah ' + (i + 1);
      if (!isObject(s)) return bad(where + ' tidak benar.');
      var kinds = KINDS.filter(function (k) { return s[k] !== undefined; });
      if (kinds.length !== 1) return bad(where + ': isi tepat satu dari ' + KINDS.join(', ') + '.');
      var kind = kinds[0], out = {};
      if (kind === 'check') {
        onlyKeys(s, ['check', 'invalid', 'message', 'level'], where);
        out = { check: readFormula(s.check, where), invalid: readInvalid(s.invalid, where), message: readText(s, 'message', where, 300, true) };
        if (s.level !== undefined) {
          if (s.level !== 'error' && s.level !== 'warning') bad(where + ': "level" hanya error atau warning.');
          out.level = s.level;
        }
        return method.compute.push(out);
      }
      if (kind === 'finish') {
        onlyKeys(s, ['finish', 'values'], where);
        out = { finish: readFormula(s.finish, where), values: {} };
        if (!isObject(s.values) || !isNumber(s.values.Q) || s.values.Q < 0) return bad(where + ': "values" harus berisi Q, angka 0 atau lebih.');
        Object.keys(s.values).forEach(function (k) {
          var v = s.values[k];
          if (!goodName(k, where)) return;
          if (isNumber(v) || typeof v === 'string') out.values[k] = v; else bad(where + ': nilai "' + k + '" harus berupa angka atau teks.');
        });
        return method.compute.push(out);
      }
      var name = goodName(s.id, where) ? s.id : '';
      if (name) where += ' (' + name + ')';
      if (name in method.constants) bad(where + ': nama ini sudah dipakai di constants.');
      onlyKeys(s, ['id', kind], where);
      out.id = name;
      if (kind === 'formula') out.formula = readFormula(s.formula, where);
      else if (kind === 'cases') {
        var list = readList(s.cases, where + ', cases');
        out.cases = list.map(function (c, n) {
          var at = where + ' pilihan ' + (n + 1), last = n === list.length - 1, one = {};
          if (!isObject(c)) { bad(at + ' tidak benar.'); return one; }
          onlyKeys(c, ['when', 'formula', 'text', 'warning'], at);
          if (c.when !== undefined) one.when = readFormula(c.when, at);
          if (last && c.when !== undefined) bad(where + ': pilihan terakhir tidak boleh memakai "when", supaya selalu ada hasilnya.');
          if (!last && c.when === undefined) bad(at + ': "when" belum diisi (hanya pilihan terakhir yang boleh tanpa "when").');
          if ((c.formula === undefined) === (c.text === undefined)) bad(at + ': isi salah satu, "formula" atau "text".');
          else if (c.text !== undefined) one.text = readText(c, 'text', at, 300, true);
          else one.formula = readFormula(c.formula, at);
          var warning = readText(c, 'warning', at, 300);
          if (warning) one.warning = warning;
          return one;
        });
      } else out[kind] = readTable(s[kind], where, kind === 'table');
      if (name) known[name] = true;
      if (name === 'Q') hasQ = true;
      method.compute.push(out);
    }
    readList(data.compute, '"compute" (langkah hitung)').forEach(readStep);
    if (!hasQ) bad('Langkah hitung belum menghasilkan "Q" (debit dalam m³/s).');
    // Q minus atau bukan angka tidak boleh sampai tercatat
    method.compute.push({
      check: 'isfinite(Q) and Q >= 0', invalid: method.variables.dynamic.map(function (v) { return v.id; }),
      message: 'Debit hasil perhitungan tidak valid. Periksa bacaan dan dimensi.'
    });

    // ----- hasil dan tampilan. Q dan l/s selalu diisi aplikasi
    if (data.output !== undefined) {
      if (!isObject(data.output)) bad('"output" tidak benar.');
      else Object.keys(data.output).forEach(function (k) {
        var v = data.output[k];
        if ((k === 'Q' && v === 'Q') || (k === 'litersPerSecond' && v === 'Q * 1000')) return;
        if (k === 'Q' || k === 'litersPerSecond') return bad('output: "' + k + '" diisi oleh aplikasi. Hapus baris itu.');
        if (goodName(k, 'output')) method.output[k] = readFormula(v, 'output "' + k + '"');
      });
    }
    method.output.Q = 'Q';
    method.output.litersPerSecond = 'Q * 1000';
    if (known.flowType && !method.output.flowType) method.output.flowType = 'flowType';
    var lines = ['Q = {Q:4} m³/s'];
    if (data.display !== undefined) {
      if (!isObject(data.display)) bad('"display" tidak benar.');
      else {
        onlyKeys(data.display, ['main', 'lines'], 'display');
        var main = data.display.main;
        if (main !== undefined && (!isObject(main) || main.value !== 'litersPerSecond')) bad('display: angka utama selalu debit dalam l/s. Hapus "main".');
        if (data.display.lines !== undefined) lines = readList(data.display.lines, 'display, lines').filter(function (line, i) {
          if (typeof line !== 'string' || line.length > 300) return bad('display, lines ke-' + (i + 1) + ' harus berupa teks pendek.');
          (line.match(/\{\w+/g) || []).forEach(function (part) {
            var n = part.slice(1);
            if (Object.prototype.hasOwnProperty.call(method.output, n)) return;
            if (known[n]) method.output[n] = n; else bad('display, lines ke-' + (i + 1) + ': nama "' + n + '" tidak dikenal.');
          });
          return true;
        });
      }
    }
    method.display = { main: { value: 'litersPerSecond', decimals: 2, unit: 'l/s' }, lines: lines };

    // ----- contoh perhitungan
    readList(data.examples, '"examples" (contoh perhitungan, minimal satu)').forEach(function (x, i) {
      var where = 'Contoh ' + (i + 1);
      if (!isObject(x) || !isObject(x.inputs)) return bad(where + ' tidak benar. Contoh: { inputs: { h1: 20, b: 100 }, litersPerSecond: 164.6 }');
      onlyKeys(x, ['inputs', 'litersPerSecond'], where);
      Object.keys(x.inputs).forEach(function (k) {
        if (inputs.indexOf(k) < 0) bad(where + ': "' + k + '" bukan nama isian.' + (/^\d+$/.test(k) ? POINT : ''));
        else if (!isNumber(x.inputs[k])) bad(where + ': "' + k + '" harus berupa angka.' + POINT);
      });
      inputs.forEach(function (k) { if (!(k in x.inputs)) bad(where + ': isian "' + k + '" belum ada.'); });
      if (!isNumber(x.litersPerSecond)) return bad(where + ': "litersPerSecond" (debit yang seharusnya, l/s) harus berupa angka.' + POINT);
      examples.push({ inputs: x.inputs, want: x.litersPerSecond, got: null });
    });
    if (!problems.length) examples.forEach(function (x, i) {
      var res = root.MethodEngine.run(method, x.inputs);
      if (!res.ok) return bad('Contoh ' + (i + 1) + ' tidak memberi hasil: ' + res.message);
      x.got = res.litersPerSecond;
      if (Math.abs(x.got - x.want) > TOLERANCE * Math.abs(x.want)) {
        bad('Contoh ' + (i + 1) + ': seharusnya ' + show(x.want) + ' l/s, hasil rumus ' + show(x.got) + ' l/s. Periksa rumus, satuan, dan "divide".');
      }
    });
    return { method: method, problems: problems, examples: examples };
  }

  function inputNames(m, kind) { return m.variables[kind].map(function (v) { return v.id + ' ' + v.unit; }).sort().join(', '); }
  // dua daftar versi (ponsel dan cadangan) tidak bisa digabung: versi sama isinya beda, atau isiannya beda
  function mergeConflicts(mine, theirs) {
    var ids = [];
    theirs.forEach(function (t) {
      var clash = mine.some(function (m) {
        return m.id === t.id && (m.ver === t.ver ? m.text !== t.text
          : ['dynamic', 'static'].some(function (k) { return inputNames(m.method, k) !== inputNames(t.method, k); }));
      });
      if (clash && ids.indexOf(t.id) < 0) ids.push(t.id);
    });
    return ids;
  }
  // Boleh disimpan? Lokasi dan catatan lama harus tetap cocok dengan isian metodenya.
  // text, method: berkas yang diimpor; stored: semua versi di ponsel dengan id itu, tertinggi dulu
  // [{ ver, text, method, hidden? }]; used: dipakai lokasi atau catatan
  // hasil: { problems: [teks], only: versi lain dihapus saat disimpan }
  function replaceCheck(text, method, stored, used) {
    var top = stored[0], problems = [];
    if (!top) return { problems: problems, only: false };
    if (!top.hidden && top.text === text) return { problems: ['Metode ini sudah terpasang, isinya sama.'], only: false };
    if (!used) return { problems: problems, only: true };
    if (top.hidden && top.text === text) return { problems: problems, only: false }; // dipasang lagi setelah dihapus
    if (compareVersion(method.version, top.ver) <= 0) {
      problems.push('Versi ' + top.ver + ' sudah dipakai lokasi atau catatan. Naikkan "version" di berkas ini supaya catatan lama tidak tertukar.');
    }
    ['dynamic', 'static'].forEach(function (kind) {
      var before = inputNames(top.method, kind), now = inputNames(method, kind);
      if (before !== now) problems.push('Isian "' + kind + '" berubah (sebelumnya: ' + (before || 'tidak ada') + '; sekarang: ' + (now || 'tidak ada') + '), padahal sudah dipakai. Pakai "id" baru untuk metode ini.');
    });
    return { problems: problems, only: false };
  }

  root.KDMethod = { parse: parse, compareVersion: compareVersion, replaceCheck: replaceCheck, mergeConflicts: mergeConflicts };
})(self);
