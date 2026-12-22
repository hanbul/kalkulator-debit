// Method engine: runs a calculator described by a method file (YAML, already
// parsed to an object) against raw input values. No DOM access, no eval().
// Requires shared/formula.js (root.Formula).
//
// Method shape:
//   id, name, description, reference   — metadata (engine ignores)
//   constants: { g: 9.81 }
//   messages:  { nan: "..." }          — error when any input is not a number
//   variables:
//     dynamic: [ { id, label, unit, divide?, default? } ]  — per-measurement
//     static:  [ { id, label, unit, divide?, default? } ]  — per-location
//   compute: ordered list of steps, each ONE of:
//     { check, invalid: [ids], message, level? }       — expr must be truthy;
//         level: "error" (default, stops with no result — hard limit) or
//         "warning" (soft limit: computation continues, message is collected)
//     { finish, values: { id: value } }                — expr truthy: assign the values and
//         skip all remaining steps; outputs that cannot be computed are left out
//     { id, formula }                                  — assign expression
//     { id, cases: [ { when?, formula|text, warning? } ] } — first match wins;
//         a case without `when` is the fallback
//     { id, table:   { x, points: [[x,y],...], outside?, invalid?, message? } }
//     { id, table2d: { x, y, xs, ys, values, outside?, invalid?, message? } }
//         outside: "clamp" (default, silent), "warn" (clamp + warning),
//         or "error" (hard limit)
//   output: { field: "expr or variable id" }
//
// Result: { ok:true, warning, warnings: [..], <output fields> }
//      or { ok:false, invalid:[ids], message }
(function (root) {
  'use strict';

  function parseLocaleFloat(v) {
    return parseFloat(String(v).trim().replace(',', '.')); // terima koma sebagai desimal
  }

  function fail(ids, message) { return { ok: false, invalid: ids || [], message: message }; }

  // linear interpolation over sorted xs; returns { v } or { outside: true, v: clamped }
  function interp1(xs, ys, x) {
    if (x <= xs[0]) return { v: ys[0], outside: x < xs[0] };
    var last = xs.length - 1;
    if (x >= xs[last]) return { v: ys[last], outside: x > xs[last] };
    for (var i = 1; i <= last; i++) {
      if (x <= xs[i]) {
        var t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
        return { v: ys[i - 1] + (ys[i] - ys[i - 1]) * t, outside: false };
      }
    }
    return { v: ys[last], outside: false }; // unreachable for sorted xs
  }

  // bilinear interpolation; values[iy][ix] over axes xs (columns), ys (rows)
  function interp2(xs, ys, values, x, y) {
    var col = [], outside = false;
    for (var iy = 0; iy < ys.length; iy++) {
      var r = interp1(xs, values[iy], x);
      outside = outside || r.outside;
      col.push(r.v);
    }
    var r2 = interp1(ys, col, y);
    return { v: r2.v, outside: outside || r2.outside };
  }

  function run(method, inputs) {
    var env = Object.create(null);
    var constants = method.constants || {};
    Object.keys(constants).forEach(function (k) { env[k] = constants[k]; });

    var vars = (method.variables && method.variables.dynamic || [])
      .concat(method.variables && method.variables.static || []);
    var allIds = vars.map(function (v) { return v.id; });

    var parsed = {};
    var anyNaN = false;
    vars.forEach(function (v) {
      var raw = inputs[v.id];
      var num = parseLocaleFloat(raw === undefined || raw === '' ? v.default : raw);
      if (!Number.isFinite(num)) anyNaN = true;
      parsed[v.id] = num;
    });
    if (anyNaN) return fail(allIds, (method.messages && method.messages.nan) || 'Semua input harus berupa angka yang valid.');
    vars.forEach(function (v) {
      env[v.id] = v.divide ? parsed[v.id] / v.divide : parsed[v.id];
    });

    var warnings = [];

    var finished = false;
    var steps = method.compute || [];
    for (var s = 0; s < steps.length && !finished; s++) {
      var step = steps[s];
      try {
        if (step.check !== undefined) {
          if (Formula.run(step.check, env) === 0) {
            if (step.level === 'warning') warnings.push(step.message);
            else return fail(step.invalid, step.message);
          }
        } else if (step.finish !== undefined) {
          if (Formula.run(step.finish, env) !== 0) {
            Object.keys(step.values).forEach(function (id) { env[id] = step.values[id]; });
            finished = true;
          }
        } else if (step.formula !== undefined) {
          env[step.id] = Formula.run(step.formula, env);
        } else if (step.cases !== undefined) {
          var matched = false;
          for (var c = 0; c < step.cases.length; c++) {
            var cs = step.cases[c];
            if (cs.when === undefined || Formula.run(cs.when, env) !== 0) {
              env[step.id] = cs.text !== undefined ? cs.text : Formula.run(cs.formula, env);
                if (cs.warning) warnings.push(cs.warning);
              matched = true;
              break;
            }
          }
          if (!matched) return fail([], 'Metode tidak valid: tidak ada kasus yang cocok untuk "' + step.id + '".');
        } else if (step.table !== undefined) {
          var t = step.table;
          var xs1 = t.points.map(function (p) { return p[0]; });
          var ys1 = t.points.map(function (p) { return p[1]; });
          var r1 = interp1(xs1, ys1, Formula.run(t.x, env));
          if (r1.outside) {
            var msg1 = t.message || 'Nilai di luar cakupan tabel untuk "' + step.id + '".';
            if (t.outside === 'error') return fail(t.invalid, msg1);
            if (t.outside === 'warn') warnings.push(msg1);
          }
          env[step.id] = r1.v;
        } else if (step.table2d !== undefined) {
          var t2 = step.table2d;
          var r2 = interp2(t2.xs, t2.ys, t2.values, Formula.run(t2.x, env), Formula.run(t2.y, env));
          if (r2.outside) {
            var msg2 = t2.message || 'Nilai di luar cakupan tabel untuk "' + step.id + '".';
            if (t2.outside === 'error') return fail(t2.invalid, msg2);
            if (t2.outside === 'warn') warnings.push(msg2);
          }
          env[step.id] = r2.v;
        } else {
          return fail([], 'Metode tidak valid: langkah ke-' + (s + 1) + ' tidak dikenal.');
        }
      } catch (e) {
        return fail([], 'Kesalahan pada metode: ' + e.message);
      }
    }

    // `warning` (first one) kept for compatibility with the pintu-sorong result shape
    var result = { ok: true, warning: warnings.length ? warnings[0] : null, warnings: warnings };
    var output = method.output || {};
    try {
      Object.keys(output).forEach(function (key) {
        var expr = output[key];
        if (expr in env) result[key] = env[expr];
        else try { result[key] = Formula.run(expr, env); } catch (e) { if (!finished) throw e; }
      });
    } catch (e) {
      return fail([], 'Kesalahan pada output metode: ' + e.message);
    }
    return result;
  }

  var api = { run: run, interp1: interp1, interp2: interp2, parseLocaleFloat: parseLocaleFloat };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MethodEngine = api;
})(typeof self !== 'undefined' ? self : this);
