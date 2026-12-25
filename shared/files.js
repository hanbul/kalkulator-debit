// Berkas ekspor dan impor: CSV, Excel (.xlsx), dan cadangan (.zip). Tanpa DOM, tanpa pustaka luar.
// `methods` = { id: metode, 'id@versi': metode } dari berkas YAML; dipakai untuk satuan parameter dan hitung ulang.
// Format: satu tabel pengukuran, parameter menjelaskan dirinya sendiri (h1_cm=100|cc=0.61).
(function (root) {
  'use strict';

  var LOG_HEADER = ['waktu', 'lokasi', 'sub_lokasi', 'metode', 'parameter', 'Q (l/s)', 'cara_baca', 'foto', 'keterangan', 'pengamat', 'catatan'];
  var LOC_HEADER = ['lokasi', 'sub_lokasi', 'metode', 'parameter'];

  function utf8(text) { return new TextEncoder().encode(text); }

  // ----- isi tabel
  function methodVars(method) {
    return method ? method.variables.dynamic.concat(method.variables.static) : [];
  }
  function paramName(v) { return v.unit ? v.id + '_' + v.unit : v.id; }

  // batas wajar tinggi air (h1) per lokasi: disimpan bersama dimensi, hanya untuk peringatan, tidak masuk rumus
  var RANGE = [
    { id: 'h1_min', label: 'Tinggi air terendah', unit: 'cm', default: '0' },
    { id: 'h1_max', label: 'Tinggi air tertinggi', unit: 'cm', default: '100' }
  ];
  // koreksi peilschaal. nol: angka yang terbaca saat tinggi air sebenarnya 0;
  // miring: m dari lereng 1 : m (1 tegak, m mendatar), 0 = peilschaal tegak
  var GAUGE = [
    { id: 'h1_nol', label: 'Titik nol peilschaal hulu', unit: 'cm', default: '0' },
    { id: 'h1_miring', label: 'Kemiringan peilschaal hulu, 1 :', unit: '', default: '0' },
    { id: 'h2_nol', label: 'Titik nol peilschaal hilir', unit: 'cm', default: '0' },
    { id: 'h2_miring', label: 'Kemiringan peilschaal hilir, 1 :', unit: '', default: '0' }
  ];
  // metode dengan h0: titik nolnya h0 itu sendiri (dikurangkan di rumusnya), jadi hanya kemiringan yang ditambah
  var SLOPE = [{ id: 'h1_miring', label: 'Kemiringan peilschaal, 1 :', unit: '', default: '0' }];
  function isZero(v) { return v.id === 'h0'; }
  // hanya untuk h1/h2 yang dibaca
  function gaugeVars(method) {
    if (!method) return [];
    if (method.variables.static.some(isZero)) return SLOPE;
    return GAUGE.filter(function (z) { return method.variables.dynamic.some(function (v) { return v.id === z.id.slice(0, 2); }); });
  }
  // dimensi, lalu koreksi peilschaal (termasuk h0), lalu batas wajar (hanya bila h1 dibaca)
  function locationVars(method) {
    var fixed = method.variables.static;
    return fixed.filter(function (v) { return !isZero(v); }).concat(fixed.filter(isZero), gaugeVars(method),
      // metode tabel: batasnya tabel itu sendiri
      !method.table && method.variables.dynamic.some(function (v) { return v.id === 'h1'; }) ? RANGE : []);
  }
  // semua parameter yang mungkin tersimpan, untuk nama dan satuannya
  function allVars(method) { return methodVars(method).concat(GAUGE, RANGE); }

  // satuan per lokasi, hanya untuk mengetik dan menampilkan; yang disimpan dan dihitung tetap cm dan l/s
  // pilihan pertama = bawaan, tidak ikut disimpan
  var UNITS = [
    { id: 'level', label: 'Tinggi air & bukaan', options: ['cm', 'm'] },
    { id: 'size', label: 'Dimensi bangunan', options: ['cm', 'm'] },
    { id: 'q', label: 'Debit', options: ['l/s', 'm³/s'] }
  ];
  // pengaturan current meter per lokasi, disimpan bersama satuannya. edge: kecepatan di tepi yang berdinding tegak, lihat edgeSpeed
  var SURVEY_SET = [
    { id: 'way', label: 'Cara hitung', options: ['Mid-section', 'Mean-section'] },
    { id: 'edge', label: 'Kecepatan di tepi tegak', options: ['Anggap 0', 'Dinding kasar', 'Dinding halus', 'Diketik'] },
    { id: 'dist', label: 'Jarak, kedalaman & muka air', options: ['m', 'cm'] }
  ];
  function readUnits(u) {
    var o = {};
    UNITS.concat(SURVEY_SET).forEach(function (x) { if (u && x.options.indexOf(u[x.id]) > 0) o[x.id] = u[x.id]; });
    return Object.keys(o).length ? o : undefined;
  }
  // h0 = bacaan peilschaal, jadi ikut satuan tinggi air
  function varUnit(method, v, units) {
    if (v.unit !== 'cm') return v.unit || '';
    var size = v.id !== 'h0' && method.variables.static.some(function (s) { return s.id === v.id; });
    return units && units[size ? 'size' : 'level'] || 'cm';
  }
  // teks angka antar satuan; selain cm <-> m dan l/s <-> m³/s dikembalikan apa adanya. toPrecision membuang sisa pembulatan komputer
  function convert(text, from, to) {
    var n = readNum(text), up = { 'm>cm': 100, 'm³/s>l/s': 1000 }[from + '>' + to], down = { 'cm>m': 100, 'l/s>m³/s': 1000 }[from + '>' + to];
    if (!n || !(up || down)) return text;
    return String(parseFloat((up ? n * up : n / down).toPrecision(12)));
  }
  function unitsText(units) {
    return UNITS.map(function (x) { return x.label.toLowerCase() + ' ' + (units && units[x.id] || x.options[0]); })
      .concat(SURVEY_SET.filter(function (x) { return units && units[x.id]; }).map(function (x) { return x.label.toLowerCase() + ' ' + units[x.id]; })).join(', ');
  }

  // Bacaan disimpan apa adanya; yang masuk rumus = (bacaan − titik nol) ÷ √(1 + m²),
  // karena peilschaal miring menunjukkan panjang di sepanjang lereng.
  // Hilir di bawah titik nol dianggap 0 (tidak menahan aliran).
  // Metode dengan h0 mengurangkan h0 sendiri, jadi h0 ditambahkan kembali: h = (h1 − h0) ÷ √(1 + m²).
  function corrected(values) {
    var o = {};
    Object.keys(values).forEach(function (id) { o[id] = values[id]; });
    ['h1', 'h2'].forEach(function (id) {
      var zero = parseFloat(values[id + '_nol']) || 0, m = parseFloat(values[id + '_miring']) || 0, n = parseFloat(values[id]);
      if ((!zero && !m) || isNaN(n)) return;
      var h0 = parseFloat(values.h0) || 0;
      n = Math.round((h0 + (n - zero - h0) / Math.sqrt(1 + m * m)) * 1e6) / 1e6; // buang sisa pembulatan komputer
      o[id] = String(id === 'h2' ? Math.max(0, n) : n);
    });
    return o;
  }
  // extra: tabel h–Q untuk metode tabel, daftar titik ukur untuk metode kecepatan–luas; units: satuan untuk pesan
  function run(method, values, extra, units) {
    if (method.survey) return withLevel(SURVEYS[method.survey].run(extra), extra && extra.wl);
    return method.table ? lookup(method, corrected(values), extra, units) : root.MethodEngine.run(method, corrected(values));
  }

  // ----- tabel h–Q
  // { h: [cm], q: [l/s] }, atau dua arah { h: [hulu], h2: [hilir], q: [[l/s atau null]] } dengan satu baris q per h
  var MIN_ROWS = 3, MAX_ROWS = 300, MAX_COLS = 100;
  function comma(n) { return String(n).replace('.', ','); }
  function tableFits(method, table) { return !!table && method.table.length === (table.h2 ? 2 : 1); }

  // letak x di antara angka yang urut naik: { a, b, t }; null bila di luar. Tepat di satu titik: a = b
  function between(list, x) {
    for (var i = 0; i < list.length; i++) {
      if (x === list[i]) return { a: i, b: i, t: 0 };
      if (x < list[i]) return i ? { a: i - 1, b: i, t: (x - list[i - 1]) / (list[i] - list[i - 1]) } : null;
    }
    return null;
  }
  function pair(at) { return at.a === at.b ? [at.a] : [at.a, at.b]; }

  // Garis lurus di antara titik. Di luar tabel, atau di sebelah sel kosong, debit tidak dihitung.
  function lookup(method, values, table, units) {
    if (!tableFits(method, table)) return { ok: false, invalid: [], message: 'Tabel debit untuk lokasi ini tidak ada.' };
    var unit = units && units.level || 'cm', at = [], problems = [], invalid = [];
    method.table.forEach(function (id, i) {
      var list = i ? table.h2 : table.h, n = parseFloat(values[id]), name = table.h2 ? (i ? 'h hilir ' : 'h hulu ') : 'h ';
      function show(v) { return comma(convert(v, 'cm', unit)); }
      at[i] = between(list, n);
      if (at[i]) return;
      invalid.push(id);
      problems.push(name + (isNaN(n) ? 'kosong' : show(n) + ' ' + unit + ' di luar tabel (' + show(list[0]) + ' s.d. ' + show(list[list.length - 1]) + ' ' + unit + ')'));
    });
    if (problems.length) return { ok: false, invalid: invalid, message: 'Debit tidak dihitung: ' + problems.join(', ') + '.' };
    var rows = pair(at[0]), cols = at[1] && pair(at[1]), note;
    function mix(list, t) { return list.length > 1 ? list[0] + (list[1] - list[0]) * t : list[0]; }
    if (cols) {
      if (rows.some(function (r) { return cols.some(function (c) { return table.q[r][c] === null; }); })) {
        return { ok: false, invalid: method.table.slice(), message: 'Debit tidak dihitung: sel tabel di sekitar bacaan ini kosong.' };
      }
      note = rows.map(function (r) {
        return 'hulu ' + comma(table.h[r]) + ' cm: ' + cols.map(function (c) { return 'hilir ' + comma(table.h2[c]) + ' cm = ' + comma(table.q[r][c]) + ' l/s'; }).join(', ');
      }).join('; ');
    } else note = rows.map(function (r) { return comma(table.h[r]) + ' cm = ' + comma(table.q[r]) + ' l/s'; }).join(', ');
    var ls = mix(rows.map(function (r) { return cols ? mix(cols.map(function (c) { return table.q[r][c]; }), at[1].t) : table.q[r]; }), at[0].t);
    return { ok: true, warning: null, warnings: [], Q: ls / 1000, litersPerSecond: ls, flowType: 'Titik tabel: ' + note };
  }

  // Baris teks -> tabel yang sudah diperiksa: { table } atau { problem, row, col }.
  // rows: [{ n: nomor baris untuk pesan, cells: [teks] }]; dua arah: baris pertama berisi h hilir mulai sel kedua.
  // units: { level, q } satuan yang diketik; bawaan cm dan l/s
  function readTable(rows, two, units) {
    var level = units && units.level || 'cm', flow = units && units.q || 'l/s', problem = null;
    function stop(row, col, text) { if (!problem) problem = { problem: (row ? 'Baris ' + row.n + ': ' : '') + text, row: row ? rows.indexOf(row) : -1, col: col }; }
    function raw(row, col) { return String(row.cells[col] === undefined ? '' : row.cells[col]).trim(); }
    // angka dalam cm atau l/s; null bila kosong atau salah
    function read(row, col, name, isQ, mayBeEmpty) {
      var text = readNum(raw(row, col)), n;
      if (text === '') { if (!mayBeEmpty) stop(row, col, name + ' kosong.'); return null; }
      n = text === null ? NaN : Math.round(parseFloat(isQ ? convert(text, flow, 'l/s') : convert(text, level, 'cm')) * 1e6) / 1e6;
      if (!(Math.abs(n) < 1e9)) { stop(row, col, name + ' "' + raw(row, col) + '" bukan angka yang benar. Contoh: 12,5'); return null; }
      if (isQ && n < 0) stop(row, col, name + ' tidak boleh minus.');
      return n;
    }
    function rising(row, col, name, now, before, beforeText) {
      if (now === null || before === null || before === undefined || now > before) return;
      stop(row, col, name + ' ' + raw(row, col) + (now === before ? ' tertulis dua kali.' : ' harus lebih besar dari ' + name + ' sebelumnya (' + beforeText + '). Urutkan dari kecil ke besar.'));
    }
    function limit(count, min, max, name) {
      if (count < min) stop(null, 0, 'Tabel minimal ' + min + ' ' + name + ', baru ada ' + count + '.');
      if (count > max) stop(null, 0, 'Tabel paling banyak ' + max + ' ' + name + ', di sini ' + count + '.');
    }
    var table = { h: [], q: [] }, body = rows, head = null, last = [];
    if (two) {
      head = rows[0] || { n: 1, cells: [] };
      body = rows.slice(1);
      table = { h: [], h2: [], q: [] };
      var width = Math.max.apply(null, [1].concat(rows.map(function (r) { return r.cells.length; })));
      while (width > 1 && rows.every(function (r) { return raw(r, width - 1) === ''; })) width--; // kolom kosong di kanan
      limit(width - 1, 2, MAX_COLS, 'kolom h hilir');
      if (problem) return problem;
      for (var c = 1; c < width; c++) {
        table.h2.push(read(head, c, 'h hilir di kolom ' + (c + 1), false));
        rising(head, c, 'h hilir', table.h2[c - 1], table.h2[c - 2], raw(head, c - 1));
      }
    }
    limit(body.length, MIN_ROWS, MAX_ROWS, two ? 'baris h hulu' : 'titik');
    if (problem && !body.length) return problem;
    var few = problem;
    problem = null; // salah ketik lebih berguna dilaporkan daripada jumlah titik
    body.forEach(function (row, i) {
      var name = two ? 'h hulu' : 'h', h = read(row, 0, name, false);
      rising(row, 0, name, h, table.h[i - 1], i ? raw(body[i - 1], 0) : '');
      table.h.push(h);
      var line = (two ? table.h2 : [0]).map(function (h2, k) {
        var col = k + 1, label = two ? 'Q di kolom ' + (col + 1) : 'Q', q = read(row, col, label, true, two);
        if (q === null) return q;
        if (last[k] && q < last[k].q) stop(row, col, label + ' (' + raw(row, col) + ') lebih kecil dari di atasnya (' + last[k].text + '). Q tidak boleh turun saat ' + name + ' naik.');
        last[k] = { q: q, text: raw(row, col) };
        return q;
      });
      if (two) line.reduce(function (left, q, k) {
        if (q !== null && left !== null && q > left) stop(row, k + 1, 'Q di kolom ' + (k + 2) + ' (' + raw(row, k + 1) + ') lebih besar dari di kirinya. Q tidak boleh naik saat h hilir naik.');
        return q === null ? left : q;
      }, null);
      table.q.push(two ? line : line[0]);
    });
    return problem || few || { table: table };
  }
  // ----- metode kecepatan–luas (current meter dan pelampung): isiannya daftar titik, selalu m, m/s, dan detik, disimpan sebagai teks angka
  // { way: 'mid' | 'mean', tools?: [alat], pts: [{ x, d, v?, e?, t? }] }; tools = salinan alat yang dipakai: [0] alat utama ({ name: '' } = tanpa alat),
  //   sisanya hanya untuk titik dengan t = urutannya di tools
  //   alat: { id?, name, type?, date?, meter?: { min?, ranges: [{ to?, a, b }] }, cal?: { a, b } }; date = tanggal kalibrasi;
  //   meter = alat putaran; tanpa meter = alat m/s, dan cal (bila ada) mengoreksi angkanya: v = a × bacaan + b
  //   pts pertama dan terakhir = tepi air, kecepatannya 0 kecuali ada e = { v } atau { m }, lihat edgeSpeed. x = jarak dari tepi, d = kedalaman.
  //   v = { d2, d6, d8 }: bacaan di 0,2d / 0,6d / 0,8d, masing-masing [kecepatan] atau [putaran, detik]; tanpa v = titik profil.
  //   meter: v = a·n + b untuk n (putaran per detik) sampai to; min = n terkecil yang masih berlaku
  var MAX_POINTS = 100, MAX_TIMES = 10, WAYS = { mid: 'Mid-section', mean: 'Mean-section' };
  function num(v) { var n = readNum(v); return n ? parseFloat(n) : NaN; }
  function short(n, digits) { return comma(parseFloat(n.toFixed(digits === undefined ? 2 : digits))); }
  function refuse(message, at) { return { ok: false, invalid: [], message: message, at: at }; } // at: urutan titik yang salah; pelampung: lihat runFloat

  function meterProblem(meter) {
    if (!meter || !meter.ranges || !meter.ranges.length) return 'Isi rumus alat dulu.';
    var last = meter.min === undefined ? 0 : num(meter.min), problem = isNaN(last) || last < 0 ? 'Rumus alat: n terkecil harus angka, tidak minus.' : '';
    meter.ranges.forEach(function (r, i) {
      if (problem) return;
      if (!(num(r.a) > 0) || isNaN(num(r.b))) problem = 'Rumus alat ' + (i + 1) + ': isi a (lebih dari 0) dan b.';
      else if (r.to === undefined && i < meter.ranges.length - 1) problem = 'Rumus alat ' + (i + 1) + ': isi batas n-nya.';
      else if (r.to !== undefined && !(num(r.to) > last)) problem = 'Rumus alat ' + (i + 1) + ': batas n harus lebih besar dari batas sebelumnya.';
      last = num(r.to);
    });
    return problem;
  }
  var TOOL_TYPES = ['Baling-baling', 'Mangkok', 'Elektromagnetik', 'Akustik', 'Lainnya'];
  // tool dan meter terpisah: bentuk sebelum v3.53
  function toolOf(s) { return s.tools ? s.tools[0] : s.tool || s.meter ? { name: s.tool || '', meter: s.meter } : null; }
  function pointTool(s, p) { return p.t ? s.tools[p.t] : toolOf(s); }
  function toolProblem(tool) {
    if (tool.meter) return meterProblem(tool.meter);
    return tool.cal && (!(num(tool.cal.a) > 0) || isNaN(num(tool.cal.b))) ? 'Kalibrasi bacaan: isi a (lebih dari 0) dan b.' : '';
  }
  // satu bacaan -> m/s; NaN bila belum lengkap. odd: penampung n di luar rentang alat
  function pointSpeed(cell, tool, odd) {
    var meter = tool && tool.meter, cal = tool && tool.cal;
    if (!cell || cell.length < 2) {
      var read = cell ? num(cell[0]) : NaN;
      return cal && read ? num(cal.a) * read + num(cal.b) : read; // terbaca 0 tetap 0
    }
    var turns = num(cell[0]), time = num(cell[1]), n = turns / time;
    if (!(turns >= 0) || !(time > 0)) return NaN;
    if (!turns) return 0; // baling-baling tidak berputar
    var range = meter.ranges.filter(function (r) { return r.to === undefined || n <= num(r.to); })[0];
    if (!range || n < num(meter.min)) odd.push(n);
    range = range || meter.ranges[meter.ranges.length - 1];
    return num(range.a) * n + num(range.b);
  }
  // kecepatan rata-rata satu titik ukur (SNI 8066:2015 rumus 5, 6, 7)
  function verticalSpeed(v, tool, odd) {
    function at(id) { return pointSpeed(v[id], tool, odd); }
    odd = odd || [];
    var ids = Object.keys(v).sort().join();
    return ids === 'd6' ? at('d6') : ids === 'd2,d8' ? (at('d2') + at('d8')) / 2 : ids === 'd2,d6,d8' ? ((at('d2') + at('d8')) / 2 + at('d6')) / 2 : NaN;
  }
  // list: [{ x, d, v }] urut dari tepi ke tepi, v undefined = titik profil -> bagian [{ to: titik, from?, area, q }]
  // SNI 8066:2015 rumus 8: lebar = setengah jarak ke titik kiri dan kanan; titik profil tidak dipakai
  function midSection(list) {
    list = list.filter(function (p) { return p.v !== undefined; });
    return list.map(function (p, i) {
      var area = p.d * ((list[i + 1] || p).x - (list[i - 1] || p).x) / 2;
      return { to: p, area: area, q: area * (p.k ? p.k * (list[i + 1] || list[i - 1]).v : p.v) }; // k hanya di tepi
    });
  }
  // tepi berdinding tegak (kedalaman lebih dari 0): e.v = kecepatan di dinding, diketik; atau e.m = pangkat ISO 748:2021 rumus 3 dan 4,
  // rata-rata dari dinding ke titik terdekat = m / (m + 1) × kecepatan titik itu (4 kasar, 10 halus).
  // Di mid-section pias tepi hanya selebar setengahnya, jadi dikali lagi (1/2)^(1/m), yaitu kecepatan di batas pias menurut rumus 3
  function edgeSpeed(p, e, way) {
    p.v = 0;
    if (!e || !(p.d > 0)) return true;
    if (e.v !== undefined) return (p.v = num(e.v)) >= 0;
    var m = num(e.m);
    p.k = m / (m + 1) * (way === 'mean' ? 1 : Math.pow(0.5, 1 / m));
    return m > 0;
  }
  // names: tepi yang kedalamannya lebih dari 0 tetapi kecepatannya dianggap 0
  function wallWarning(names) {
    if (!names.length) return [];
    var text = names.join(names.length > 2 ? ', ' : ' dan ');
    return [text[0].toUpperCase() + text.slice(1) + ' berdinding tegak, tetapi kecepatannya dianggap 0: debit cenderung terlalu kecil. Pilih dinding kasar atau halus.'];
  }
  // luas di antara dua titik ukur (melewati titik profil) × rata-rata kecepatannya
  function meanSection(list) {
    var parts = [], area = 0, from = list[0];
    for (var i = 1; i < list.length; i++) {
      area += (list[i].x - list[i - 1].x) * (list[i].d + list[i - 1].d) / 2;
      if (list[i].v === undefined) continue;
      parts.push({ from: from, to: list[i], area: area, q: area * (from.k ? from.k * list[i].v : list[i].k ? list[i].k * from.v : (from.v + list[i].v) / 2) });
      area = 0;
      from = list[i];
    }
    return parts;
  }
  function total(parts, id) { return parts.reduce(function (n, p) { return n + p[id]; }, 0); }
  // jarak dan kedalaman satu penampang -> [{ x, d }], atau { problem, at }
  function readSection(pts, name) {
    var list = [];
    for (var i = 0; i < pts.length; i++) {
      var p = { x: num(pts[i].x), d: num(pts[i].d) }, title = name(i);
      if (isNaN(p.x)) return { problem: title + ': isi jarak dari tepi.', at: i };
      if (!(p.d >= 0)) return { problem: title + ' (' + short(p.x) + ' m): isi kedalaman, tidak boleh minus.', at: i };
      if (i && p.x <= list[i - 1].x) return { problem: title + ': jarak ' + short(p.x, 3) + ' m harus lebih besar dari ' + short(list[i - 1].x, 3) + ' m di titik sebelumnya.', at: i };
      list.push(p);
    }
    return list;
  }
  function edgeName(count, name) {
    return function (i) { return i === 0 ? 'Tepi awal' : i === count - 1 ? 'Tepi akhir' : name + ' ' + i; };
  }

  function runMeter(s) {
    if (!s || !s.pts || s.pts.length < 3) return refuse('Isi kedua tepi dan minimal satu titik ukur.');
    // nomor titik sama dengan di layar: titik profil tidak bernomor
    function name(i) {
      return i === 0 || i === s.pts.length - 1 ? edgeName(s.pts.length, '')(i) : s.pts[i].v ? 'Titik ' + s.pts.slice(1, i + 1).filter(function (p) { return p.v; }).length : 'Titik profil';
    }
    var list = readSection(s.pts, name), last = s.pts.length - 1;
    if (list.problem) return refuse(list.problem, list.at);
    var odd = [], deep = [], shallow = [], unused = 0, used = [], tools = s.tools || [toolOf(s)];
    for (var n = 0; n < tools.length; n++) {
      if (tools[n] && toolProblem(tools[n])) return refuse((tools.length > 1 ? (tools[n].name || 'Tanpa nama') + ': ' : '') + toolProblem(tools[n]));
    }
    for (var i = 0; i <= last; i++) {
      var v = s.pts[i].v, p = list[i];
      p.i = i;
      if (!v) {
        if (i && i < last) unused++;
        else if (!edgeSpeed(p, s.pts[i].e, s.way)) return refuse(name(i) + ': isi kecepatan di tepi, tidak boleh minus.', i);
        continue;
      }
      if (i === 0 || i === last) return refuse(name(i) + ': kecepatan di tepi dianggap 0, tidak diisi.', i);
      if (!(p.d > 0)) return refuse(name(i) + ' (' + short(p.x) + ' m): kedalaman titik ukur harus lebih dari 0.', i);
      var tool = pointTool(s, s.pts[i]), spin = Object.keys(v).some(function (id) { return v[id].length > 1; });
      if (spin && (!tool || !tool.meter)) return refuse(name(i) + ': bacaannya putaran, tetapi alatnya tidak punya rumus putaran.', i);
      if (used.indexOf(tool) < 0) used.push(tool);
      p.v = verticalSpeed(v, tool, odd);
      if (p.v < 0 && !Object.keys(v).some(function (id) { return num(v[id][0]) < 0; })) return refuse(name(i) + ' (' + short(p.x) + ' m): kecepatan menurut kalibrasi alat minus. Periksa bacaan dan rumus alat.', i);
      if (!(p.v >= 0) || Object.keys(v).some(function (id) { return num(v[id][0]) < 0; })) {
        return refuse(name(i) + ' (' + short(p.x) + ' m): isi ' + (spin ? 'putaran dan detik' : 'kecepatan') + ', tidak boleh minus.', i);
      }
      if (p.d > 0.75 && !v.d2) deep.push(p);
      if (p.d < 0.75 && v.d2) shallow.push(p);
    }
    var measured = last - 1 - unused;
    if (!measured) return refuse('Isi minimal satu titik ukur dengan kecepatan.');
    var parts = s.way === 'mean' ? meanSection(list) : midSection(list), Q = total(parts, 'q'), area = total(parts, 'area');
    var warnings = wallWarning([0, last].filter(function (i) { return list[i].d > 0 && !s.pts[i].e; }).map(function (i) { return i ? 'tepi akhir' : 'tepi awal'; }));
    function places(points) { return points.slice(0, 4).map(function (p) { return short(p.x); }).join('; ') + (points.length > 4 ? '; …' : '') + ' m'; }
    // SNI 8066:2015 pasal 7.2
    var big = parts.filter(function (p) { return p.q > Q / 5 * (1 + 1e-9); }).sort(function (a, b) { return b.q - a.q; });
    if (big.length) {
      warnings.push(big.length + ' bagian memuat lebih dari 1/5 debit. Terbesar ' + Math.round(big[0].q / Q * 100) + '%, ' +
        (big[0].from ? 'antara ' + short(big[0].from.x) + ' dan ' + short(big[0].to.x) + ' m' : 'di sekitar ' + short(big[0].to.x) + ' m') + '. Tambah titik ukur di sana (SNI 8066).' +
        (parts.filter(function (p) { return p.q > 0; }).length < 5 ? ' Perlu paling sedikit 5 bagian supaya semuanya bisa di bawah 1/5.' : ''));
    }
    // SNI 8066:2015 pasal 8.3.1
    if (deep.length) warnings.push('Kedalaman lebih dari 0,75 m sebaiknya diukur di 0,2d dan 0,8d: titik ' + places(deep) + '.');
    if (shallow.length) warnings.push('Kedalaman kurang dari 0,75 m sebaiknya diukur di 0,6d: titik ' + places(shallow) + '.');
    if (odd.length) warnings.push('Putaran di luar rentang rumus alat: ' + odd.slice(0, 4).map(function (n) { return short(n, 3); }).join('; ') + ' putaran/detik.');
    if (unused && s.way !== 'mean') warnings.push(unused + ' titik profil tidak dipakai di mid-section.');
    return surveyResult(Q, area, WAYS[s.way] + ', ' + measured + ' titik ukur' + toolsText(used) + edgeText(s, list), warnings, parts, list);
  }
  function toolsText(used) {
    var names = used.filter(function (t) { return t && t.name; }).map(function (t) { return t.name; });
    return names.length ? ', alat ' + names.join(' + ') + (names.length < used.length ? ' (sebagian titik tanpa alat)' : '') : '';
  }
  function edgeText(s, list) {
    var last = list.length - 1, texts = [0, last].map(function (i) {
      return list[i].k ? 'dinding m = ' + short(num(s.pts[i].e.m)) + ' (ISO 748)' : list[i].v ? 'v ' + short(list[i].v, 3) + ' m/s' : '0';
    });
    return texts[0] === '0' && texts[1] === '0' ? '' : ', tepi awal ' + texts[0] + ', tepi akhir ' + texts[1];
  }
  function surveyResult(Q, area, text, warnings, parts, list) {
    var speed = area ? Q / area : 0;
    return {
      ok: true, Q: Q, litersPerSecond: Q * 1000, area: area, speed: speed, warnings: warnings, parts: parts, list: list,
      flowType: text + ', luas ' + short(area, 3) + ' m², v rata-rata ' + short(speed, 3) + ' m/s'
    };
  }
  // muka air di peilschaal, m: { a: awal, z: akhir }, boleh salah satu. Tidak mengubah debit.
  // SNI 8066:2015 pasal 6.2.4: dirata-rata langsung hanya bila selisihnya kurang dari 10 cm
  function withLevel(res, wl) {
    if (!res.ok || !wl) return res;
    var a = num(wl.a), z = num(wl.z), diff = Math.round(Math.abs(z - a) * 1000) / 10;
    if (wl.a !== undefined && isNaN(a) || wl.z !== undefined && isNaN(z)) return refuse('Muka air: isi dengan angka.');
    if (diff >= 10) res.warnings.push('Muka air berubah ' + short(diff, 1) + ' cm selama pengukuran (batas SNI 8066 untuk dirata-rata: kurang dari 10 cm). Sebaiknya ukur ulang saat muka air tenang.');
    else if (!isNaN(diff)) res.level = parseFloat(((a + z) / 2).toFixed(4));
    return res;
  }
  function packSurvey(method, s) {
    var res = method && method.survey ? SURVEYS[method.survey].run(s) : { ok: false };
    return res.ok ? SURVEYS[method.survey].pack(s) + '|luas_m2=' + res.area.toFixed(4) + '|v_m/s=' + res.speed.toFixed(4) +
      (s.wl && s.wl.a !== undefined ? '|muka_air_awal_m=' + s.wl.a : '') + (s.wl && s.wl.z !== undefined ? '|muka_air_akhir_m=' + s.wl.z : '') +
      (s.start ? '|jam_mulai=' + s.start : '') + (s.sky ? '|cuaca=' + s.sky.toLowerCase() : '') : '';
  }
  // untuk laporan (SNI 8066:2015 pasal 11), tidak mengubah debit: start = jam mulai 'HH:MM', sky = cuaca
  var SKIES = ['Cerah', 'Berawan', 'Hujan'];

  // dari cadangan: hanya bentuk yang dikenal dan angka yang sah; null bila ada yang salah
  function strict(read) {
    return function (s) {
      try {
        var out = read(s);
        if (out && s.wl) {
          out.wl = {};
          ['a', 'z'].forEach(function (id) { if (s.wl[id] !== undefined) out.wl[id] = need(s.wl[id]); });
        }
        if (out && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.start)) out.start = s.start;
        if (out && SKIES.indexOf(s.sky) >= 0) out.sky = s.sky;
        return out;
      } catch (e) { return null; }
    };
  }
  function need(v) {
    var n = typeof v === 'string' || typeof v === 'number' ? readNum(v) : null;
    if (!n) throw new Error('bukan angka');
    return n;
  }
  function listOf(a, max, read) {
    if (!Array.isArray(a) || !a.length || a.length > max) throw new Error('bukan daftar');
    return a.map(read);
  }
  function readPoint(p) { return { x: need(p.x), d: need(p.d) }; }
  function readMeter(m) {
    var out = { ranges: listOf(m.ranges, 3, function (r) {
      var o = {};
      if (r.to !== undefined) o.to = need(r.to);
      o.a = need(r.a);
      o.b = need(r.b);
      return o;
    }) };
    if (m.min !== undefined) out.min = need(m.min);
    return out;
  }
  function readTool(t) {
    var out = {};
    if (typeof t.id === 'string' && t.id) out.id = t.id.slice(0, 60);
    out.name = typeof t.name === 'string' ? t.name.slice(0, 60) : '';
    if (TOOL_TYPES.indexOf(t.type) >= 0) out.type = t.type;
    if (/^\d{4}-\d\d-\d\d$/.test(t.date)) out.date = t.date;
    if (t.meter) out.meter = readMeter(t.meter);
    else if (t.cal) out.cal = { a: need(t.cal.a), b: need(t.cal.b) };
    return out;
  }
  function readMeterSurvey(s) {
    if (!Object.prototype.hasOwnProperty.call(WAYS, s.way)) return null;
    var out = { way: s.way };
    if (toolOf(s)) out.tools = listOf(s.tools || [toolOf(s)], MAX_POINTS, readTool);
    out.pts = listOf(s.pts, MAX_POINTS, function (p) {
      var o = readPoint(p);
      if (p.e) o.e = p.e.v !== undefined ? { v: need(p.e.v) } : { m: need(p.e.m) };
      if (p.v) {
        o.v = {};
        ['d2', 'd6', 'd8'].forEach(function (id) { if (p.v[id]) o.v[id] = listOf(p.v[id], 2, need); });
      }
      if (p.t !== undefined) {
        if (!p.v || !(p.t > 0) || !out.tools || !out.tools[p.t]) throw new Error('alat tidak ada');
        o.t = p.t;
      }
      return o;
    });
    return out;
  }
  // ----- pelampung: { k, len, secs: [[{ x, d, e? }]], tracks: [{ x, t: [detik] }] }; secs: 1 sampai 3 penampang, titik pertama dan terakhir = tepi air
  // e, hanya di tepi: { m }, lihat edgeSpeed; tanpa e kecepatan di tepi = 0
  // at saat ditolak: 'len', 'k', 'sec<penampang>-<titik>', atau 'track<lintasan>', dihitung dari 0
  function runFloat(s) {
    if (!s || !s.secs || !s.secs.length) return refuse('Isi penampang: jarak dan kedalaman dari tepi ke tepi.');
    var k = num(s.k), len = num(s.len), secs = [], width = 0, walls = [], open = false, bare = []; // open: ada tepi yang kecepatannya dianggap 0; bare: di antaranya yang punya kedalaman
    for (var i = 0; i < s.secs.length; i++) {
      var title = 'Penampang' + (s.secs.length > 1 ? ' ' + (i + 1) : '');
      if (s.secs[i].length < 2) return refuse(title + ': isi minimal dua titik, yaitu kedua tepi air.');
      var list = readSection(s.secs[i], edgeName(s.secs[i].length, 'Titik'));
      if (list.problem) return refuse(title + '. ' + list.problem, 'sec' + i + '-' + list.at);
      var edges = [0, list.length - 1].map(function (n) { return edgeSpeed(list[n], s.secs[i][n].e, 'mean'); });
      if (!edges[0] || !edges[1]) return refuse(title + ': pangkat m di dinding harus lebih dari 0.');
      [0, list.length - 1].forEach(function (n) {
        if (list[n].k) return walls.push(num(s.secs[i][n].e.m));
        open = true;
        if (list[n].d > 0) bare.push('tepi ' + (n ? 'akhir' : 'awal') + (s.secs.length > 1 ? ' penampang ' + (i + 1) : ''));
      });
      secs.push(list);
      width = Math.max(width, list[list.length - 1].x - list[0].x);
    }
    if (!(k > 0)) return refuse('Isi koefisien k, lebih dari 0.', 'k');
    if (!(len > 0)) return refuse('Isi panjang lintasan, lebih dari 0.', 'len');
    if (!s.tracks || !s.tracks.length) return refuse('Isi minimal satu lintasan: jarak dari tepi dan waktu tempuh.');
    var tracks = [], single = [], quick = [], uneven = [];
    for (i = 0; i < s.tracks.length; i++) {
      var x = num(s.tracks[i].x), times = s.tracks[i].t.map(num), name = 'Lintasan ' + (i + 1);
      if (isNaN(x)) return refuse(name + ': isi jarak dari tepi.', 'track' + i);
      if (i && x <= tracks[i - 1].x) return refuse(name + ': jarak ' + short(x, 3) + ' m harus lebih besar dari ' + short(tracks[i - 1].x, 3) + ' m di lintasan sebelumnya.', 'track' + i);
      if (secs.some(function (list) { return x <= list[0].x || x >= list[list.length - 1].x; })) return refuse(name + ' (' + short(x) + ' m) harus berada di antara kedua tepi air di semua penampang.', 'track' + i);
      if (!times.length || times.some(function (t) { return !(t > 0); })) return refuse(name + ': isi waktu tempuh dalam detik, lebih dari 0.', 'track' + i);
      var mean = times.reduce(function (a, b) { return a + b; }, 0) / times.length;
      tracks.push({ x: x, time: mean, surface: len / mean, v: k * len / mean });
      if (times.length < 2) single.push(i + 1);
      if (mean < 40) quick.push(i + 1);
      if (times.some(function (t) { return Math.abs(t - mean) > 0.2 * mean; })) uneven.push(i + 1); // batas 20% pilihan kami, bukan dari standar
    }
    // setiap penampang: titik lintasan disisipkan di antara titik dasar, lalu mean-section (Tabel B.3)
    var parts = null, shown = []; // shown: tiap penampang untuk skema
    secs.forEach(function (list) {
      var all = list.slice();
      tracks.forEach(function (t) {
        for (var n = 1; all[n].x < t.x; n++);
        if (all[n].x === t.x) all[n] = { x: t.x, d: all[n].d, v: t.v };
        else all.splice(n, 0, { x: t.x, d: all[n - 1].d + (all[n].d - all[n - 1].d) * (t.x - all[n - 1].x) / (all[n].x - all[n - 1].x), v: t.v });
      });
      var own = meanSection(all);
      all.forEach(function (p, n) { p.i = n; });
      shown.push({ ok: true, list: all, parts: own, Q: total(own, 'q') });
      if (!parts) parts = own.map(function () { return { area: 0, q: 0 }; });
      own.forEach(function (p, n) {
        parts[n].area += p.area / secs.length;
        parts[n].q += p.q / secs.length;
      });
    });
    var warnings = wallWarning(bare);
    // SNI 8066:2015 pasal 8.3.2
    if (tracks.length < 3) warnings.push('SNI 8066 meminta paling sedikit 3 lintasan, baru ada ' + tracks.length + '.' + (open ? ' Debit cenderung terlalu kecil karena kecepatan di tepi dianggap 0.' : ''));
    if (single.length) warnings.push('Ukur paling sedikit dua kali: lintasan ' + single.join(', ') + '.');
    if (uneven.length) warnings.push('Waktu ulangan berbeda lebih dari 20% dari rata-ratanya: lintasan ' + uneven.join(', ') + '. Periksa angkanya.');
    if (quick.length && len < 3 * width) warnings.push('Waktu tempuh kurang dari 40 detik (lintasan ' + quick.join(', ') + '). Boleh hanya bila ruas lurusnya paling sedikit 3 × lebar aliran = ' + short(3 * width, 1) + ' m.');
    if (k < 0.5 || k > 0.98) warnings.push('Koefisien k di luar rentang SNI 8066 (0,50 sampai 0,98).');
    var guide = floatGuide(s.secs), more = guide ? Math.round((k / guide.k - 1) * 100) : 0;
    // batas 10% pilihan kami, bukan dari standar
    if (Math.abs(more) > 10) warnings.push('Koefisien k ' + short(k) + ' lebih ' + (more > 0 ? 'besar ' : 'kecil ') + Math.abs(more) + '% dari tabel USBR (' + short(guide.k) + ' untuk dalam ' + short(guide.depth) + ' m), begitu juga debitnya. Abaikan bila k ini hasil pembandingan dengan current meter.');
    if (secs.length < 2) warnings.push('Baru satu penampang. SNI 8066 meminta penampang di hulu dan hilir lintasan.');
    var res = surveyResult(total(parts, 'q'), total(parts, 'area'), 'Pelampung, ' + tracks.length + ' lintasan, ' + secs.length + ' penampang, k = ' + short(k) +
      (walls.length ? ', dinding m = ' + walls.filter(function (m, n) { return walls.indexOf(m) === n; }).map(function (m) { return short(m); }).join(' dan ') + ' (ISO 748)' + (open ? ' di sebagian tepi' : '') : ''), warnings, parts, tracks);
    res.secs = shown;
    return res;
  }
  // luas basah satu penampang (m²), null bila belum lengkap; pts seperti di runFloat
  function sectionArea(pts) {
    var list = readSection(pts, String);
    if (list.problem || list.length < 2) return null;
    return total(meanSection(list.map(function (p, n) { return { x: p.x, d: p.d, v: n && n < list.length - 1 ? undefined : 0 }; })), 'area');
  }
  // k menurut kedalaman rata-rata: USBR, Water Measurement Manual, Tabel 13-1 (kaki); di antaranya ditarik garis lurus. Hanya petunjuk dan peringatan, tidak mengubah hitungan
  var FLOAT_K = [[1, 0.66], [2, 0.68], [3, 0.7], [4, 0.72], [5, 0.74], [6, 0.76], [9, 0.77], [12, 0.78], [15, 0.79], [20, 0.8]];
  // secs: seperti di runFloat -> { depth, k }, null bila penampangnya belum lengkap
  function floatGuide(secs) {
    var depths = [];
    for (var i = 0; i < secs.length; i++) {
      var area = sectionArea(secs[i]);
      if (area === null) return null;
      depths.push(area / (num(secs[i][secs[i].length - 1].x) - num(secs[i][0].x)));
    }
    var depth = depths.reduce(function (a, b) { return a + b; }, 0) / depths.length, feet = Math.min(20, Math.max(1, depth / 0.3048));
    if (!(depth > 0)) return null;
    for (var n = 1; FLOAT_K[n][0] < feet; n++);
    var a = FLOAT_K[n - 1], b = FLOAT_K[n];
    return { depth: depth, k: a[1] + (b[1] - a[1]) * (feet - a[0]) / (b[0] - a[0]) };
  }
  function readFloatSurvey(s) {
    return {
      k: need(s.k), len: need(s.len),
      secs: listOf(s.secs, 3, function (pts) {
        return listOf(pts, MAX_POINTS, function (p) { return Object.assign(readPoint(p), p.e && { e: { m: need(p.e.m) } }); });
      }),
      tracks: listOf(s.tracks, MAX_POINTS, function (t) { return { x: need(t.x), t: listOf(t.t, MAX_TIMES, need) }; })
    };
  }
  // run: hasil seperti metode lain, ditambah area, speed, parts, dan list; read: dari cadangan; pack: teks untuk kolom parameter
  var SURVEYS = {
    meter: {
      run: runMeter, read: strict(readMeterSurvey), rows: meterRows,
      pack: function (s) { return 'cara=' + WAYS[s.way].toLowerCase() + '|titik=' + s.pts.filter(function (p) { return p.v; }).length; }
    },
    float: {
      run: runFloat, read: strict(readFloatSurvey), rows: floatRows,
      pack: function (s) { return 'k=' + s.k + '|L_m=' + s.len + '|lintasan=' + s.tracks.length + '|penampang=' + s.secs.length; }
    }
  };
  // kebalikan readTable: baris sel berisi angka cm dan l/s, sel kosong = ''
  function tableRows(table) {
    var body = table.h.map(function (h, i) { return [h].concat(table.q[i]).map(function (v) { return v === null ? '' : v; }); });
    return table.h2 ? [[''].concat(table.h2)].concat(body) : body;
  }
  // "3 titik, h 10 s.d. 20 cm, Q 31,6 s.d. 89,4 l/s"
  function tableText(table, units) {
    var level = units && units.level || 'cm', flow = units && units.q || 'l/s';
    function span(list, from, to) {
      return comma(convert(Math.min.apply(null, list), from, to)) + ' s.d. ' + comma(convert(Math.max.apply(null, list), from, to)) + ' ' + to;
    }
    var q = [].concat.apply([], table.q).filter(function (v) { return v !== null; });
    return (table.h2 ? table.h.length + ' × ' + table.h2.length + ' titik, h hulu ' : table.h.length + ' titik, h ') + span(table.h, 'cm', level) +
      (table.h2 ? ', h hilir ' + span(table.h2, 'cm', level) : '') + ', Q ' + span(q, 'l/s', flow);
  }
  function sameTable(a, b) { return JSON.stringify([a.h, a.h2, a.q]) === JSON.stringify([b.h, b.h2, b.q]); }
  // "Setelah koreksi peilschaal: hulu 40 cm, hilir 12 cm"; '' bila tidak ada koreksi
  function gaugeText(values, units) {
    var unit = units && units.level || 'cm';
    var real = corrected(values);
    var list = ['h1', 'h2'].filter(function (id) {
      return values[id] !== undefined && (parseFloat(values[id + '_nol']) || parseFloat(values[id + '_miring']));
    }).map(function (id) {
      var name = values.h0 !== undefined ? 'tinggi air ' : id === 'h1' ? 'hulu ' : 'hilir ';
      return name + String(convert(Math.round((real[id] - (parseFloat(values.h0) || 0)) * 100) / 100, 'cm', unit)).replace('.', ',') + ' ' + unit;
    });
    return list.length ? 'Setelah koreksi peilschaal: ' + list.join(', ') : '';
  }
  // titik nol dan kemiringan ikut di catatan hanya bila bukan 0
  function addGauge(method, from, values) {
    gaugeVars(method).forEach(function (z) { if (parseFloat(from[z.id])) values[z.id] = from[z.id]; else delete values[z.id]; });
    return values;
  }

  // lokasi lama belum punya koreksi peilschaal dan batas: pakai angka umum
  function withDefaults(values) {
    var o = {};
    Object.keys(values).forEach(function (id) { o[id] = values[id]; });
    GAUGE.concat(RANGE).forEach(function (v) { if (o[v.id] === undefined) o[v.id] = v.default; });
    return o;
  }
  // teks peringatan bila bacaan h1 di luar batas lokasi; '' bila wajar
  function rangeWarning(method, locValues, values, units) {
    var h1 = method.variables.dynamic.filter(function (v) { return v.id === 'h1'; })[0], limits = withDefaults(locValues);
    if (!h1 || method.table) return ''; // metode tabel sudah menolak bacaan di luar tabelnya
    var n = parseFloat(values.h1);
    if (n >= parseFloat(limits.h1_min) && n <= parseFloat(limits.h1_max)) return '';
    var unit = units && units.level || 'cm';
    function show(v) { return String(convert(v, 'cm', unit)).replace('.', ','); }
    return h1.label + ' ' + show(values.h1) + ' ' + unit + ' di luar batas wajar lokasi ini (' + show(limits.h1_min) + ' s.d. ' + show(limits.h1_max) + ' ' + unit + '). Periksa bacaan dan satuannya.';
  }

  // teks angka bertitik yang rapi: ".5" -> "0.5", "5." -> "5"
  function plain(v) { return String(v).replace(/^(-?)\./, function (_, s) { return s + '0.'; }).replace(/\.$/, ''); }

  function packParams(method, values) {
    var names = {};
    allVars(method).forEach(function (v) { names[v.id] = paramName(v); });
    return Object.keys(values).map(function (id) { return (names[id] || id) + '=' + plain(values[id]); }).join('|');
  }

  // waktu setempat: "2026-12-22 14:05:33"
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function localDay(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function localTime(d) { return localDay(d) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }

  function photoFile(id) { return id ? 'foto/' + id + '.jpg' : ''; }

  // keterangan: kondisi aliran, peringatan, hasil hitung ulang yang berbeda, tanda diubah
  function remarks(r) {
    var list = (r.note ? [r.note] : []).concat(r.warn || []);
    if (r.recalc !== undefined) list.push(recalcText(r));
    if (r.edited) list.push('Diubah ' + localTime(new Date(r.edited)));
    return list.join(' | ');
  }
  function recalcText(r) {
    return r.recalc === null ? 'Q tidak cocok: hitung ulang tidak memberi hasil'
      : 'Q tidak cocok: hitung ulang ' + r.recalc.toFixed(2).replace('.', ',') + ' l/s';
  }

  function subOf(locs, name) { return locs[name] && locs[name].sub || ''; }

  // Q tetap angka dan waktu tetap Date; penulis CSV/Excel yang mengubah bentuknya
  // locs: daftar lokasi, untuk memisahkan "BMK1 ka" menjadi BMK1 dan ka
  function logRow(r, methods, locs) {
    var sub = subOf(locs, r.loc);
    return [new Date(r.t), root.KDStore.building(r.loc, sub), sub, r.m + '@' + r.ver, r.survey ? packSurvey(methods[r.m + '@' + r.ver], r.survey) : packParams(methods[r.m], r.in), r.ls, r.read, photoFile(r.photo), remarks(r), r.by || '', r.memo || ''];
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
  function logCsv(rows, methods, locs) {
    return csv(LOG_HEADER, rows.map(function (r) { return logRow(r, methods, locs); }));
  }
  function locationsCsv(locs, methods) {
    return csv(LOC_HEADER, Object.keys(locs).map(function (name) {
      var l = locs[name], m = methods[l.method];
      return [root.KDStore.building(name, l.sub), l.sub || '', m ? l.method + '@' + m.version : l.method, packParams(m, l.values)];
    }));
  }

  // ----- titik ukur satu per satu, satu baris per bacaan; hasil titik (v rata-rata, luas, q) hanya di baris bacaan pertamanya
  // mean-section dan pelampung: luas dan q milik bagian dari titik sebelumnya sampai titik ini. Jumlah kolom q = Q.
  var POINT_HEADER = ['waktu', 'lokasi', 'sub_lokasi', 'metode', 'jenis', 'no', 'jarak_m', 'dalam_m', 'posisi', 'putaran', 'detik', 'v_m/s', 'v_rata_m/s', 'luas_m2', 'q (l/s)', 'alat'];
  function fine(n) { return parseFloat(n.toFixed(4)); }
  function partCells(v, part) { return [v === undefined ? '' : fine(v), part ? fine(part.area) : '', part ? fine(part.q * 1000) : '']; }
  // readings: [[posisi, putaran, detik, v]]
  function readingRows(start, readings, result) {
    return (readings.length ? readings : [['', '', '', '']]).map(function (c, i) { return start.concat(c, i ? ['', '', ''] : result); });
  }
  function meterRows(s, res) {
    var n = 0, out = [];
    res.list.forEach(function (p, i) {
      var v = s.pts[i].v, edge = i === 0 || i === res.list.length - 1, tool = pointTool(s, s.pts[i]);
      var readings = ['d2', 'd6', 'd8'].filter(function (id) { return v && v[id]; }).map(function (id) {
        var c = v[id], turns = c.length > 1;
        return ['0.' + id[1] + 'd', turns ? num(c[0]) : '', turns ? num(c[1]) : '', fine(pointSpeed(c, tool, []))];
      });
      out = out.concat(readingRows([edge ? 'tepi' : v ? 'titik' : 'profil', v ? ++n : '', p.x, p.d], readings,
        partCells(p.k ? undefined : p.v, res.parts.filter(function (part) { return part.to === p; })[0])).map(function (c) { return c.concat(v && tool && tool.name || ''); }));
    });
    return out;
  }
  function floatRows(s, res) {
    var out = [];
    s.secs.forEach(function (pts, n) {
      pts.forEach(function (p, i) { out = out.concat(readingRows(['penampang ' + (n + 1), i + 1, num(p.x), num(p.d)], [], ['', '', ''])); });
    });
    res.list.forEach(function (t, i) {
      out = out.concat(readingRows(['lintasan', i + 1, t.x, ''], s.tracks[i].t.map(function (sec, n) { return ['t' + (n + 1), '', num(sec), fine(num(s.len) / num(sec))]; }), partCells(t.v, res.parts[i])));
    });
    return out.concat(readingRows(['tepi akhir', '', '', ''], [], partCells(0, res.parts[res.parts.length - 1])));
  }
  function pointRows(rows, methods, locs) {
    var out = [];
    rows.forEach(function (r) {
      var m = methods[r.m + '@' + r.ver], res = r.survey && m && m.survey ? run(m, {}, r.survey) : { ok: false };
      if (!res.ok) return;
      var start = logRow(r, methods, locs).slice(0, 4);
      SURVEYS[m.survey].rows(r.survey, res).forEach(function (c) { out.push(start.concat(c, c.length < 11 ? '' : [])); }); // pelampung tanpa kolom alat
    });
    return out;
  }
  function pointCsv(rows) { // angka sebagai teks: semua angka di belakang koma ikut
    return csv(POINT_HEADER, rows.map(function (r) { return r.map(function (v) { return typeof v === 'number' ? String(v) : v; }); }));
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

  // ----- Excel: angka dan tanggal asli
  function xml(v) {
    return String(v).replace(/[^\t\n\r\u0020-\ufffd]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // tanggal Excel = jumlah hari sejak 30-12-1899, waktu setempat
  function excelDate(d) {
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 86400000 + 25569;
  }
  function colName(i) { return (i > 25 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26); }
  // sheets: [{ name, header, rows, widths, plain, filter }]; plain: angka tampil lengkap (bukan dua desimal), tanpa tombol saringan kecuali filter
  function xlsx(sheets) {
    var NS = 'http://schemas.openxmlformats.org/', HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    function text(ref, v, style) {
      return '<c r="' + ref + '" t="inlineStr"' + (style ? ' s="' + style + '"' : '') + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
    }
    function cell(v, ref, plain) {
      if (v instanceof Date) return '<c r="' + ref + '" s="2"><v>' + excelDate(v) + '</v></c>';
      if (typeof v === 'number') return Number.isFinite(v) ? '<c r="' + ref + '"' + (plain ? '' : ' s="3"') + '><v>' + v + '</v></c>' : '';
      return v === '' || v === null || v === undefined ? '' : text(ref, v);
    }
    function sheetXml(s) {
      var lines = ['<row r="1">' + s.header.map(function (h, i) { return typeof h === 'number' ? cell(h, colName(i) + 1, true) : text(colName(i) + 1, h, 1); }).join('') + '</row>'];
      s.rows.forEach(function (r, y) {
        lines.push('<row r="' + (y + 2) + '">' + r.map(function (v, i) { return cell(v, colName(i) + (y + 2), s.plain); }).join('') + '</row>');
      });
      return HEAD + '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main">' +
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
        '<cols>' + s.widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>' +
        '<sheetData>' + lines.join('') + '</sheetData>' +
        (s.plain && !s.filter ? '' : '<autoFilter ref="A1:' + colName(s.header.length - 1) + (s.rows.length + 1) + '"/>') + '</worksheet>';
    }
    function each(make) { return sheets.map(function (s, i) { return make(i + 1, s); }).join(''); }
    var REL = NS + 'officeDocument/2006/relationships', PKG = NS + 'package/2006/', CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    return zip([
      { name: '[Content_Types].xml', data: HEAD + '<Types xmlns="' + PKG + 'content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="' + CT + 'sheet.main+xml"/>' +
        each(function (n) { return '<Override PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="' + CT + 'worksheet+xml"/>'; }) +
        '<Override PartName="/xl/styles.xml" ContentType="' + CT + 'styles+xml"/></Types>' },
      { name: '_rels/.rels', data: HEAD + '<Relationships xmlns="' + PKG + 'relationships">' +
        '<Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: HEAD + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + REL + '">' +
        '<sheets>' + each(function (n, s) { return '<sheet name="' + xml(s.name) + '" sheetId="' + n + '" r:id="rId' + n + '"/>'; }) + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: HEAD + '<Relationships xmlns="' + PKG + 'relationships">' +
        each(function (n) { return '<Relationship Id="rId' + n + '" Type="' + REL + '/worksheet" Target="worksheets/sheet' + n + '.xml"/>'; }) +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + REL + '/styles" Target="styles.xml"/></Relationships>' },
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
        '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>' }
    ].concat(sheets.map(function (s, i) { return { name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s) }; })), CT + 'sheet');
  }
  function logXlsx(rows, methods, locs) {
    var points = pointRows(rows, methods, locs);
    return xlsx([{ name: 'Pengukuran', header: LOG_HEADER, rows: rows.map(function (r) { return logRow(r, methods, locs); }), widths: [20, 20, 12, 20, 50, 12, 11, 14, 60, 20, 40] }]
      .concat(points.length ? { name: 'Titik ukur', header: POINT_HEADER, rows: points, widths: [20, 20, 12, 20, 13, 6, 10, 10, 9, 10, 9, 10, 12, 10, 12, 18], plain: true, filter: true } : []));
  }

  // ----- berkas satu tabel h–Q, selalu cm dan l/s; table kosong = template
  // two = tabel dua arah: sel kiri atas berisi judul, sisa baris pertama h hilir
  var TABLE_HEADER = ['h (cm)', 'Q (l/s)'], TABLE_CORNER = 'Q (l/s): h hulu (cm) ke bawah / h hilir (cm) ke kanan';
  function tableSheet(table, two) { // baris pertama = judul
    var rows = table ? tableRows(table) : [];
    return two ? { header: [TABLE_CORNER].concat(rows.length ? rows.shift().slice(1) : []), rows: rows } : { header: TABLE_HEADER, rows: rows };
  }
  function tableCsv(table, two) {
    var s = tableSheet(table, two);
    return csv(s.header.map(String), s.rows.map(function (r) { return r.map(String); })); // teks: semua angka di belakang koma ikut
  }
  // lembar kedua hanya contoh, tidak pernah dibaca
  function tableXlsx(table, two) {
    var s = tableSheet(table, two), example = two
      ? tableSheet({ h: [20, 30, 40, 50], h2: [0, 10, 20, 30], q: [[80, 80, null, null], [150, 150, 135, null], [230, 230, 230, 190], [325, 325, 325, 305]] }, true)
      : tableSheet({ h: [10, 15, 20, 25], q: [31.6, 58.1, 89.4, 125] });
    var notes = two ? ['Angka ini hanya contoh. Isi tabel Anda di lembar "Tabel": h hilir di baris 1 mulai kolom B, h hulu di kolom A mulai baris 2.',
      'h dari kecil ke besar, dalam cm. Q dalam l/s. Tulisan di sel A1 jangan diubah.',
      'Kosongkan sel yang tidak mungkin, misalnya hilir lebih tinggi dari hulu. Mulai h hilir dari 0.',
      'Minimal 3 baris h hulu dan 2 kolom h hilir. Lembar "Contoh" tidak dibaca aplikasi.']
      : ['Angka ini hanya contoh. Isi tabel Anda di lembar "Tabel", mulai baris 2.', 'h dari kecil ke besar, dalam cm. Q dalam l/s. Judul kolom jangan diubah.',
        'Jarak h paling jauh 5 cm, lebih rapat di dekat 0: di antara dua titik dipakai garis lurus.', 'Minimal 3 titik. Lembar "Contoh" tidak dibaca aplikasi.'];
    var widths = (two ? [52] : [14]).concat(example.header.slice(1).map(function () { return 14; }));
    return xlsx([
      { name: 'Tabel', header: s.header, rows: s.rows, widths: widths, plain: true },
      { name: 'Contoh', header: example.header.concat('Keterangan'), widths: widths.concat(110), plain: true, rows: example.rows.map(function (r, i) { return r.concat(notes[i]); }) }
    ]);
  }

  // ----- cadangan lengkap: data.json (untuk dipulihkan) + CSV (untuk dibaca)
  // data.tools: daftar alat [{ id, name, ... }], semuanya ikut
  // data.own: metode sendiri, semua versi [{ id, ver, text, hidden? }]; data.tables: tabel h–Q menurut id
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
      var own = data.own || [], tables = Object.create(null); // hanya tabel yang dipakai isi cadangan ini
      Object.keys(data.locations).map(function (name) { return data.locations[name]; }).concat(rows).forEach(function (r) {
        if (r.table && data.tables && data.tables[r.table]) tables[r.table] = data.tables[r.table];
      });
      tables = Object.keys(tables).map(function (id) { return tables[id]; });
      var surveyed = rows.some(function (r) { return r.survey; }) ||
        Object.keys(data.locations).some(function (name) { var m = methods[data.locations[name].method]; return m && m.survey; });
      var json = {
        // 2 = berisi metode sendiri, 3 = berisi tabel h–Q, 4 = berisi pengukuran kecepatan–luas atau alat; aplikasi yang lebih lama menolaknya dan meminta pembaruan
        format: 'kalkulator-debit', version: surveyed || (data.tools || []).length ? 4 : tables.length ? 3 : own.length ? 2 : 1, created: new Date().toISOString(),
        from: options.from || '', to: options.to || '',
        locations: Object.keys(data.locations).map(function (name) {
          return { name: name, method: data.locations[name].method, values: data.locations[name].values, sub: data.locations[name].sub, units: data.locations[name].units, sharedH1: data.locations[name].sharedH1, table: data.locations[name].table, tool: data.locations[name].tool };
        }),
        measurements: rows,
        methods: own.length ? own.map(function (r) { return { id: r.id, ver: r.ver, text: r.text, hidden: r.hidden }; }) : undefined,
        tables: tables.length ? tables : undefined,
        tools: (data.tools || []).length ? data.tools : undefined,
        photos: photos.map(function (p) { return { id: p.id, type: p.type, file: photoFile(p.id) }; })
      };
      var points = pointRows(rows, methods, data.locations);
      return zip([
        { name: 'data.json', data: JSON.stringify(json, null, 1) },
        { name: 'pengukuran.csv', data: logCsv(rows, methods, data.locations) },
        { name: 'lokasi.csv', data: locationsCsv(data.locations, methods) }
      ].concat(points.length ? { name: 'titik-ukur.csv', data: pointCsv(points) } : [], photos.map(function (p, i) { return { name: photoFile(p.id), data: new Uint8Array(blobs[i]) }; })));
    });
  }

  // ----- membaca berkas

  // angka yang diketik: koma atau titik sebagai desimal, tanpa pemisah ribuan.
  // hasil: teks bertitik ("0.61"), '' bila kosong, null bila bukan angka
  function readNum(raw) {
    raw = String(raw === undefined || raw === null ? '' : raw).trim();
    if (raw === '') return '';
    return /^-?(\d+([.,]\d*)?|[.,]\d+)$/.test(raw) ? raw.replace(',', '.') : null;
  }

  // syarat metode yang hanya menyangkut dimensi; hasil: langkah yang dilanggar atau null
  function staticProblem(method, values) {
    var limits = withDefaults(values);
    var bad = ['h1_miring', 'h2_miring'].filter(function (id) { return parseFloat(limits[id]) < 0; });
    if (bad.length) return { invalid: bad, message: 'Kemiringan peilschaal tidak boleh minus. Isi 0 bila tegak.' };
    if (parseFloat(limits.h1_min) >= parseFloat(limits.h1_max)) {
      return { invalid: ['h1_min', 'h1_max'], message: 'Tinggi air terendah harus lebih kecil dari yang tertinggi.' };
    }
    var ids = Object.keys(values), env = Object.create(null);
    Object.keys(method.constants || {}).forEach(function (k) { env[k] = method.constants[k]; });
    method.variables.static.forEach(function (v) { env[v.id] = parseFloat(values[v.id]) / (v.divide || 1); });
    var steps = method.compute || [];
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i];
      if (!s.check || s.level === 'warning' || !(s.invalid || []).every(function (id) { return ids.indexOf(id) !== -1; })) continue;
      try { if (root.Formula.run(s.check, env) === 0) return s; } catch (e) { /* butuh nilai bacaan: diperiksa saat mengukur */ }
    }
    return null;
  }

  // isi zip -> Promise { nama: Uint8Array }; setiap berkas diperiksa jumlah pengamannya
  function unzip(bytes) {
    var broken = 'Berkas zip rusak atau tidak lengkap.';
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = bytes.length - 22, out = Object.create(null);
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) return Promise.reject(new Error(broken));
    var jobs = [], at = v.getUint32(end + 16, true);
    function add(name, how, raw, crc) {
      var data = Promise.resolve(raw);
      if (how === 8 && root.DecompressionStream) {
        data = new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()
          .then(function (b) { return new Uint8Array(b); }, function () { throw new Error(broken); });
      } else if (how !== 0) throw new Error('Zip ini dimampatkan ulang dan tidak bisa dibuka di sini. Pakai berkas asli dari aplikasi.');
      jobs.push(data.then(function (d) {
        if (crc32(d) !== crc) throw new Error(broken);
        out[name] = d;
      }));
    }
    try {
      for (var i = v.getUint16(end + 10, true); i > 0; i--) {
        if (v.getUint32(at, true) !== 0x02014b50) throw new Error(broken);
        var nameLen = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true), size = v.getUint32(at + 20, true);
        var start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        if (start + size > bytes.length) throw new Error(broken);
        add(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen)), v.getUint16(at + 10, true),
          bytes.subarray(start, start + size), v.getUint32(at + 16, true));
        at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      }
    } catch (e) { return Promise.reject(e instanceof RangeError ? new Error(broken) : e); }
    return Promise.all(jobs).then(function () { return out; });
  }

  function isObject(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  // nilai menurut nama; null bila ada yang bukan angka
  function readValues(o) {
    if (!isObject(o)) return null;
    var out = {}, ok = true;
    Object.keys(o).forEach(function (id) {
      out[id] = readNum(o[id]);
      if (out[id] === null) ok = false;
    });
    return ok ? out : null;
  }
  function textList(a) { return Array.isArray(a) ? a.filter(function (s) { return typeof s === 'string'; }) : []; }
  function numberOrNull(n) { return typeof n === 'number' && Number.isFinite(n) ? n : null; }

  // Hitung ulang Q dengan versi metode yang sama. Hasil: 'cocok', 'beda' (r.recalc diisi),
  // atau 'lewat' (versi metode itu tidak ada di aplikasi)
  function recalculate(r, methods, tables) {
    var m = methods[r.m + '@' + r.ver] || methods[r.m];
    delete r.recalc;
    if (!m || m.version !== r.ver || (m.table && !tableFits(m, tables[r.table]))) return 'lewat';
    var res = run(m, r.in, m.survey ? r.survey : tables[r.table]);
    var ls = res.ok ? numberOrNull(res.litersPerSecond) : null;
    if (ls === r.ls || (ls !== null && r.ls !== null && Math.abs(ls - r.ls) <= 1e-6 * Math.max(1, Math.abs(ls)))) return 'cocok';
    r.recalc = ls;
    return 'beda';
  }

  function isTime(t) { return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(t) && !isNaN(new Date(t)); }

  // cadangan .zip -> { from, to, locations, measurements, photos, own, tables, methods, skipped: [teks], different, unchecked }
  // own dan tables: metode sendiri dan tabel yang lolos pemeriksaan; methods: metode di ponsel ditambah yang dari cadangan
  // mine: tabel h–Q di ponsel, menurut id
  function readBackup(bytes, methods, mine) {
    return unzip(bytes).then(function (files) {
      var json;
      try { json = JSON.parse(new TextDecoder().decode(files['data.json'])); } catch (e) { json = null; }
      if (!isObject(json) || json.format !== 'kalkulator-debit') throw new Error('Ini bukan cadangan Kalkulator Debit.');
      if ([1, 2, 3, 4].indexOf(json.version) < 0) throw new Error('Cadangan dibuat oleh aplikasi yang lebih baru. Perbarui aplikasi dulu.');
      var out = { from: String(json.from || ''), to: String(json.to || ''), locations: [], measurements: [], photos: [], own: [], tables: [], tools: [], methods: Object.create(null), skipped: [], different: 0, unchecked: 0 };

      // metode sendiri diperiksa seperti saat diimpor satu per satu
      var known = out.methods;
      Object.keys(methods).forEach(function (k) { known[k] = methods[k]; });
      (Array.isArray(json.methods) ? json.methods : []).forEach(function (r, i) {
        var p = isObject(r) && typeof r.text === 'string' ? root.KDMethod.parse(r.text) : { problems: ['isi tidak benar'] };
        if (p.problems.length) return out.skipped.push('Metode ' + (isObject(r) && r.id || 'ke-' + (i + 1)) + ': ' + p.problems[0]);
        var m = p.method, row = { id: m.id, ver: m.version, text: r.text, method: m };
        if (r.hidden === true) row.hidden = true;
        out.own.push(row);
        known[m.id + '@' + m.version] = m;
        if (!known[m.id] || root.KDMethod.compareVersion(m.version, known[m.id].version) >= 0) known[m.id] = m;
      });

      // tabel diperiksa seperti saat diketik
      var tables = Object.create(null); // id di cadangan -> tabel
      (Array.isArray(json.tables) ? json.tables : []).forEach(function (t, i) {
        var ok = isObject(t) && typeof t.id === 'string' && t.id && Array.isArray(t.h) && Array.isArray(t.q) && t.q.length === t.h.length &&
          (t.h2 === undefined || (Array.isArray(t.h2) && t.q.every(function (r) { return Array.isArray(r) && r.length === t.h2.length; })));
        var read = ok ? readTable(tableRows(t).map(function (cells, k) { return { n: k + 1, cells: cells }; }), !!t.h2) : { problem: 'isi tidak benar' };
        if (read.problem) return out.skipped.push('Tabel ke-' + (i + 1) + ': ' + read.problem);
        // id sama tetapi isinya lain (berkas pernah diubah): dijadikan tabel tersendiri
        var clash = mine && mine[t.id] && !sameTable(mine[t.id], read.table);
        read.table.id = clash ? root.KDStore.newId() : t.id;
        tables[t.id] = read.table;
        out.tables.push(read.table);
      });

      (Array.isArray(json.tools) ? json.tools : []).forEach(function (t, i) {
        var tool = null;
        try { tool = readTool(t); } catch (e) { /* isi tidak benar */ }
        if (!tool || !tool.id || !tool.name || toolProblem(tool) || out.tools.some(function (x) { return x.id === tool.id; })) {
          return out.skipped.push('Alat ' + (tool && tool.name || 'ke-' + (i + 1)) + ': isi tidak benar');
        }
        out.tools.push(tool);
      });

      (Array.isArray(json.locations) ? json.locations : []).forEach(function (l, i) {
        var values = isObject(l) ? readValues(l.values) : null;
        if (!values || typeof l.name !== 'string' || !l.name || typeof l.method !== 'string') {
          return out.skipped.push('Lokasi ' + (isObject(l) && l.name || 'ke-' + (i + 1)) + ': isi tidak benar');
        }
        if (!known[l.method]) return out.skipped.push('Lokasi ' + l.name + ': metode "' + l.method + '" tidak ada di aplikasi');
        var loc = { name: l.name, method: l.method, values: values };
        if (known[l.method].table) {
          if (!tableFits(known[l.method], tables[l.table])) return out.skipped.push('Lokasi ' + l.name + ': tabel debitnya tidak ada atau salah');
          loc.table = tables[l.table].id;
        }
        if (typeof l.sub === 'string' && l.sub && l.name.length > l.sub.length + 1 && l.name.slice(-l.sub.length - 1) === ' ' + l.sub) loc.sub = l.sub;
        if (readUnits(l.units)) loc.units = readUnits(l.units);
        if (l.sharedH1 === true) loc.sharedH1 = true;
        if (known[l.method].survey === 'meter' && out.tools.some(function (t) { return t.id === l.tool; })) loc.tool = l.tool;
        out.locations.push(loc);
      });

      var seen = Object.create(null);
      (Array.isArray(json.measurements) ? json.measurements : []).forEach(function (r, i) {
        var values = isObject(r) ? readValues(r.in) : null;
        var ok = values && typeof r.id === 'string' && r.id && !seen[r.id] && typeof r.m === 'string' && typeof r.ver === 'string' &&
          typeof r.loc === 'string' && isTime(r.t);
        if (!ok) return out.skipped.push('Catatan ke-' + (i + 1) + (isObject(r) && r.t ? ' (' + r.t + ')' : '') + ': isi tidak benar');
        var m = known[r.m + '@' + r.ver] || known[r.m], survey = m && m.survey && SURVEYS[m.survey].read(r.survey);
        if (m && m.survey && !survey) return out.skipped.push('Catatan ke-' + (i + 1) + ' (' + r.t + '): daftar titik ukur tidak benar');
        seen[r.id] = true;
        var row = {
          id: r.id, t: r.t, loc: r.loc, m: r.m, ver: r.ver, in: values, Q: numberOrNull(r.Q), ls: numberOrNull(r.ls),
          note: typeof r.note === 'string' ? r.note : '', warn: textList(r.warn),
          read: typeof r.read === 'string' ? r.read : 'manual', photo: typeof r.photo === 'string' ? r.photo : null
        };
        if (isTime(r.edited)) row.edited = r.edited;
        if (typeof r.by === 'string' && r.by) row.by = r.by;
        if (typeof r.memo === 'string' && r.memo) row.memo = r.memo.slice(0, 500);
        if (survey) row.survey = survey;
        var check = recalculate(Object.assign(row, { table: r.table }), known, tables);
        if (tables[r.table]) row.table = tables[r.table].id; else delete row.table;
        if (check === 'beda') out.different++;
        if (check === 'lewat') out.unchecked++;
        out.measurements.push(row);
      });

      (Array.isArray(json.photos) ? json.photos : []).forEach(function (p) {
        var data = isObject(p) && typeof p.id === 'string' && files[p.file];
        if (!data) return out.skipped.push('Foto ' + (isObject(p) ? p.id : '') + ': berkas tidak ada');
        var type = /^image\/(jpeg|png|webp)$/.test(p.type) ? p.type : 'image/jpeg';
        out.photos.push({ id: p.id, type: type, blob: new Blob([data], { type: type }) });
      });
      return out;
    });
  }

  // isi berkas teks, juga yang disimpan ulang oleh Excel lama
  function decodeText(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) { return new TextDecoder('windows-1252').decode(bytes); }
  }

  // .xlsx -> [{ n: nomor baris, cells: [teks] }] dari lembar "Tabel", atau lembar pertama bila tidak ada
  function readSheet(files) {
    function doc(name) {
      var d = files[name] && new DOMParser().parseFromString(new TextDecoder().decode(files[name]), 'application/xml');
      return d && !d.getElementsByTagName('parsererror').length ? d : null;
    }
    function all(node, tag) { return node ? Array.prototype.slice.call(node.getElementsByTagNameNS('*', tag)) : []; }
    function textOf(node) { // tanpa tulisan bantu baca (rPh)
      return all(node, 't').filter(function (t) { return t.parentNode.localName !== 'rPh'; }).map(function (t) { return t.textContent; }).join('');
    }
    var sheets = all(doc('xl/workbook.xml'), 'sheet');
    var chosen = sheets.filter(function (s) { return s.getAttribute('name').trim().toLowerCase() === 'tabel'; })[0] || sheets[0];
    var id = chosen && Array.prototype.filter.call(chosen.attributes, function (a) { return a.localName === 'id' && a.name !== 'id'; })[0];
    var rel = all(doc('xl/_rels/workbook.xml.rels'), 'Relationship').filter(function (r) { return id && r.getAttribute('Id') === id.value; })[0];
    var target = rel && rel.getAttribute('Target');
    var sheet = target && doc(target[0] === '/' ? target.slice(1) : 'xl/' + target);
    if (!sheet) throw new Error('Isi berkas Excel ini tidak dikenali.');
    var shared = all(doc('xl/sharedStrings.xml'), 'si').map(textOf), last = 0;
    return all(sheet, 'row').map(function (r) {
      last = parseInt(r.getAttribute('r'), 10) || last + 1;
      var row = { n: last, cells: [] };
      all(r, 'c').forEach(function (c) {
        var ref = /^[A-Z]+/.exec(c.getAttribute('r') || ''), at = row.cells.length, kind = c.getAttribute('t') || 'n', v = all(c, 'v')[0];
        if (ref) at = ref[0].split('').reduce(function (n, ch) { return n * 26 + ch.charCodeAt(0) - 64; }, 0) - 1;
        if (at > MAX_COLS) at = MAX_COLS + 1; // kolom yang terlalu jauh ditolak oleh readTable
        while (row.cells.length < at) row.cells.push('');
        var text = kind === 'inlineStr' ? textOf(c) : v ? v.textContent : '';
        if (kind === 's') text = shared[parseInt(text, 10)] || '';
        // angka komputer: 31.600000000000001 -> 31.6, sisa hitungan rumus yang sangat kecil -> 0
        if (kind === 'n' && text !== '') text = Math.abs(parseFloat(text)) < 1e-6 ? '0' : String(parseFloat(text));
        row.cells[at] = text;
      });
      return row;
    });
  }

  // berkas .xlsx atau .csv -> Promise tabel yang sudah diperiksa; gagal dengan pesan yang menyebut baris di berkas
  function readTableFile(bytes, two) {
    var rows;
    if (bytes[0] === 0xD0 && bytes[1] === 0xCF) return Promise.reject(new Error('Berkas .xls lama atau berkata sandi tidak bisa dibaca. Simpan ulang sebagai .xlsx tanpa kata sandi.'));
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      rows = unzip(bytes).catch(function () {
        throw new Error('Berkas Excel tidak bisa dibuka: rusak, atau browser ponsel ini terlalu lama. Coba simpan sebagai CSV.');
      }).then(readSheet);
    } else rows = Promise.resolve(parseCsv(decodeText(bytes)).map(function (cells) { return { n: cells.n, cells: cells }; }));
    return rows.then(function (list) {
      list = list.filter(function (r) { return r.cells.some(function (c) { return String(c).trim() !== ''; }); });
      var head = (list[0] || { cells: [] }).cells.map(function (c) { return String(c || '').trim().replace(/\s+/g, ' ').toLowerCase(); });
      var want = two ? [TABLE_CORNER] : TABLE_HEADER;
      if (want.some(function (h, i) { return head[i] !== h.toLowerCase(); })) {
        throw new Error((two ? 'Sel kiri atas harus "' : 'Judul kolom harus "') + want.join('" dan "') + (two ? '".' : '" di baris paling atas.') + ' Pakai templatenya supaya satuannya tidak tertukar.');
      }
      var res = readTable(two ? list : list.slice(1), two);
      if (res.problem) throw new Error(res.problem);
      return res.table;
    });
  }

  // CSV -> baris sel (dengan .n = nomor baris di berkas); pemisah ";" atau "," (Excel berbahasa Inggris) dikenali dari judul
  function parseCsv(text) {
    text = text.replace(/^\ufeff/, '');
    var sep = /^[^\r\n;]*,/.test(text) ? ',' : ';';
    var rows = [], cells = [], cell = '', quoted = false, line = 0;
    for (var i = 0; i <= text.length; i++) {
      var ch = text[i];
      if (quoted && ch !== undefined) {
        if (ch !== '"') cell += ch;
        else if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else if (ch === '"' && cell === '') quoted = true;
      else if (ch === sep) { cells.push(cell); cell = ''; }
      else if (ch === '\n' || ch === undefined) {
        cells.push(cell.replace(/\r$/, ''));
        cells.n = ++line;
        if (cells.some(function (s) { return s.trim() !== ''; })) rows.push(cells);
        cells = [];
        cell = '';
      } else cell += ch;
    }
    return rows;
  }

  // CSV lokasi -> [{ name, method, values }] atau [{ name, error }] per baris
  // locs: lokasi di ponsel; berkas lama tanpa kolom sub_lokasi mempertahankan kode yang sudah ada
  function readLocations(bytes, methods, locs) {
    var rows = parseCsv(decodeText(bytes)), seen = Object.create(null);
    var head = (rows.shift() || []).map(function (h) { return h.trim().toLowerCase(); });
    var hasSub = head[1] === 'sub_lokasi';
    if (!hasSub) head.splice(1, 0, 'sub_lokasi');
    if (head.slice(0, 4).join(';') !== LOC_HEADER.join(';')) throw new Error('Baris judul harus: ' + LOC_HEADER.join(';'));
    return rows.map(function (cells) {
      var base = (cells[0] || '').trim(), sub = hasSub ? (cells.splice(1, 1)[0] || '').trim() : subOf(locs || {}, base);
      var name = hasSub && base ? root.KDStore.fullName(base, sub) : base, id = (cells[1] || '').trim(), values = {}, error = '';
      var at = id.split('@'), m = methods[at[0]];
      if (!name) error = 'nama lokasi kosong';
      else if (seen[name]) error = 'nama lokasi dobel';
      else if (!m) error = 'metode "' + id + '" tidak dikenal' + (/^sendiri-/.test(id) ? '. Impor dulu berkas metodenya (Hitung cepat, menu ⋮, Metode sendiri)' : '');
      else if (at.length > 1 && at[1] !== m.version) error = 'versi metode "' + id + '" tidak ada di aplikasi';
      seen[name] = true;
      if (error) return { name: name, error: error };

      var vars = {};
      locationVars(m).forEach(function (v) { vars[paramName(v)] = v; });
      (cells[2] || '').split('|').forEach(function (part) {
        var eq = part.indexOf('='), key = part.slice(0, eq).trim(), v = vars[key];
        var value = readNum(part.slice(eq + 1));
        if (error || (m.survey && !part.trim())) return; // tanpa dimensi: kolomnya kosong
        if (eq < 0 || !Object.prototype.hasOwnProperty.call(vars, key)) error = 'parameter "' + part.trim() + '" tidak dikenal';
        else if (values[v.id] !== undefined) error = key + ' tertulis dua kali';
        else if (!value) error = key + ': "' + part.slice(eq + 1).trim() + '" bukan angka yang benar';
        else values[v.id] = value;
      });
      Object.keys(vars).forEach(function (key) {
        if (!error && values[vars[key].id] === undefined && withDefaults({})[vars[key].id] === undefined) error = key + ' belum diisi';
      });
      var problem = error ? null : staticProblem(m, values);
      if (problem) error = problem.message;
      if (error) return { name: name, error: error };
      var loc = { name: name, method: m.id, values: values };
      if (sub) loc.sub = sub;
      if (locs && locs[name] && locs[name].units) loc.units = locs[name].units; // satuan tampilan, hulu bersama, dan alat tidak ada di CSV
      if (locs && locs[name] && locs[name].sharedH1) loc.sharedH1 = true;
      if (locs && locs[name] && locs[name].tool && locs[name].method === m.id) loc.tool = locs[name].tool;
      if (m.table) { // tabelnya juga tidak ada di CSV ini: yang sudah di ponsel dipertahankan
        if (!locs || !locs[name] || locs[name].method !== m.id) return { name: name, error: 'tabel debit tidak ada di CSV lokasi. Tambah lokasinya di aplikasi, atau pulihkan dari cadangan .zip' };
        loc.table = locs[name].table;
      }
      return loc;
    });
  }

  function sameLocation(a, b) {
    var va = withDefaults(a.values), vb = withDefaults(b.values), ka = Object.keys(va);
    return a.method === b.method && (a.sub || '') === (b.sub || '') && unitsText(a.units) === unitsText(b.units) && !a.sharedH1 === !b.sharedH1 && a.table === b.table && a.tool === b.tool && ka.length === Object.keys(vb).length && ka.every(function (k) {
      return readNum(va[k]) === readNum(vb[k]) || parseFloat(va[k]) === parseFloat(vb[k]);
    });
  }

  root.KDFiles = {
    readNum: readNum, staticProblem: staticProblem, unzip: unzip, readBackup: readBackup, readLocations: readLocations, sameLocation: sameLocation,
    localDay: localDay, localTime: localTime, methodVars: methodVars, allVars: allVars, gaugeVars: gaugeVars, rangeVars: RANGE, run: run, readTable: readTable, meterProblem: meterProblem, verticalSpeed: verticalSpeed, tableRows: tableRows, sameTable: sameTable, tableText: tableText, tableCsv: tableCsv, tableXlsx: tableXlsx, readTableFile: readTableFile, tableFits: tableFits, gaugeText: gaugeText, addGauge: addGauge, locationVars: locationVars, withDefaults: withDefaults, rangeWarning: rangeWarning, recalcText: recalcText,
    toolTypes: TOOL_TYPES, maxTimes: MAX_TIMES, skies: SKIES, floatK: FLOAT_K, floatGuide: floatGuide, sectionArea: sectionArea, toolOf: toolOf, pointTool: pointTool, toolProblem: toolProblem, units: UNITS, surveySet: SURVEY_SET, readUnits: readUnits, varUnit: varUnit, convert: convert, unitsText: unitsText,
    logCsv: logCsv, locationsCsv: locationsCsv, logXlsx: logXlsx, zip: zip, crc32: crc32, backup: backup
  };
})(self);
