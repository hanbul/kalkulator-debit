// Formula parser + evaluator for method files. No eval(), no DOM access.
// Grammar (lowest to highest precedence):
//   or  ->  and ('or' and)*
//   and ->  not ('and' not)*
//   not ->  'not' not | cmp
//   cmp ->  sum (('<'|'<='|'>'|'>='|'=='|'!=') sum)?
//   sum ->  mul (('+'|'-') mul)*
//   mul ->  neg (('*'|'/') neg)*
//   neg ->  '-' neg | pow
//   pow ->  primary ('^' neg)?          (right-associative)
//   primary -> number | ident | ident '(' args ')' | '(' or ')'
// Booleans are 1/0. Unknown identifiers throw at evaluation time.
// Plain script (not an ES module) so it works over file://.
(function (root) {
  'use strict';

  var FUNCTIONS = {
    sqrt: function (x) { return Math.sqrt(x); },
    exp: function (x) { return Math.exp(x); },
    ln: function (x) { return Math.log(x); },
    abs: function (x) { return Math.abs(x); },
    tan: function (x) { return Math.tan(x); },
    min: function () { return Math.min.apply(null, arguments); },
    max: function () { return Math.max.apply(null, arguments); },
    isfinite: function (x) { return Number.isFinite(x) ? 1 : 0; }
  };

  function tokenize(src) {
    var tokens = [], i = 0, n = src.length;
    var twoChar = { '<=': 1, '>=': 1, '==': 1, '!=': 1 };
    while (i < n) {
      var c = src[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
      if (c >= '0' && c <= '9' || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
        var j = i;
        while (j < n && (src[j] >= '0' && src[j] <= '9' || src[j] === '.')) j++;
        var num = src.slice(i, j);
        if ((num.match(/\./g) || []).length > 1) throw new Error('Angka tidak valid: "' + num + '"');
        tokens.push({ t: 'num', v: parseFloat(num) });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        var k = i;
        while (k < n && /[A-Za-z0-9_]/.test(src[k])) k++;
        tokens.push({ t: 'ident', v: src.slice(i, k) });
        i = k; continue;
      }
      if (twoChar[src.slice(i, i + 2)]) { tokens.push({ t: 'op', v: src.slice(i, i + 2) }); i += 2; continue; }
      if ('+-*/^()<>,'.indexOf(c) !== -1) { tokens.push({ t: 'op', v: c }); i++; continue; }
      throw new Error('Karakter tidak dikenal: "' + c + '"');
    }
    return tokens;
  }

  function parse(src) {
    var tokens = tokenize(src), pos = 0;

    function peek() { return tokens[pos]; }
    function nextIs(t, v) { var tk = tokens[pos]; return tk && tk.t === t && (v === undefined || tk.v === v); }
    function take(t, v) {
      if (!nextIs(t, v)) throw new Error('Rumus tidak valid di dekat "' + (peek() ? peek().v : 'akhir') + '": ' + src);
      return tokens[pos++];
    }

    function parseOr() {
      var node = parseAnd();
      while (nextIs('ident', 'or')) { pos++; node = { op: 'or', a: node, b: parseAnd() }; }
      return node;
    }
    function parseAnd() {
      var node = parseNot();
      while (nextIs('ident', 'and')) { pos++; node = { op: 'and', a: node, b: parseNot() }; }
      return node;
    }
    function parseNot() {
      if (nextIs('ident', 'not')) { pos++; return { op: 'not', a: parseNot() }; }
      return parseCmp();
    }
    function parseCmp() {
      var node = parseSum();
      if (nextIs('op') && ['<', '<=', '>', '>=', '==', '!='].indexOf(peek().v) !== -1) {
        var op = take('op').v;
        node = { op: op, a: node, b: parseSum() };
      }
      return node;
    }
    function parseSum() {
      var node = parseMul();
      while (nextIs('op', '+') || nextIs('op', '-')) {
        var op = take('op').v;
        node = { op: op, a: node, b: parseMul() };
      }
      return node;
    }
    function parseMul() {
      var node = parseNeg();
      while (nextIs('op', '*') || nextIs('op', '/')) {
        var op = take('op').v;
        node = { op: op, a: node, b: parseNeg() };
      }
      return node;
    }
    function parseNeg() {
      if (nextIs('op', '-')) { pos++; return { op: 'neg', a: parseNeg() }; }
      return parsePow();
    }
    function parsePow() {
      var node = parsePrimary();
      if (nextIs('op', '^')) { pos++; node = { op: '^', a: node, b: parseNeg() }; } // right-assoc, allows 2^-3
      return node;
    }
    function parsePrimary() {
      if (nextIs('num')) return { op: 'num', v: take('num').v };
      if (nextIs('ident')) {
        var name = take('ident').v;
        if (name === 'and' || name === 'or' || name === 'not')
          throw new Error('Rumus tidak valid: "' + name + '" bukan nama variabel: ' + src);
        if (nextIs('op', '(')) {
          pos++;
          var args = [];
          if (!nextIs('op', ')')) {
            args.push(parseOr());
            while (nextIs('op', ',')) { pos++; args.push(parseOr()); }
          }
          take('op', ')');
          if (!Object.prototype.hasOwnProperty.call(FUNCTIONS, name)) throw new Error('Fungsi tidak dikenal: "' + name + '"');
          return { op: 'call', name: name, args: args };
        }
        return { op: 'var', name: name };
      }
      if (nextIs('op', '(')) { pos++; var node = parseOr(); take('op', ')'); return node; }
      throw new Error('Rumus tidak valid di dekat "' + (peek() ? peek().v : 'akhir') + '": ' + src);
    }

    var ast = parseOr();
    if (pos !== tokens.length)
      throw new Error('Rumus tidak valid, sisa "' + tokens[pos].v + '": ' + src);
    return ast;
  }

  function evaluate(node, env) {
    switch (node.op) {
      case 'num': return node.v;
      case 'var':
        if (!(node.name in env)) throw new Error('Variabel tidak dikenal: "' + node.name + '"');
        return env[node.name];
      case 'call': return FUNCTIONS[node.name].apply(null, node.args.map(function (a) { return evaluate(a, env); }));
      case 'neg': return -evaluate(node.a, env);
      case '+': return evaluate(node.a, env) + evaluate(node.b, env);
      case '-': return evaluate(node.a, env) - evaluate(node.b, env);
      case '*': return evaluate(node.a, env) * evaluate(node.b, env);
      case '/': return evaluate(node.a, env) / evaluate(node.b, env);
      case '^': return Math.pow(evaluate(node.a, env), evaluate(node.b, env));
      case '<': return evaluate(node.a, env) < evaluate(node.b, env) ? 1 : 0;
      case '<=': return evaluate(node.a, env) <= evaluate(node.b, env) ? 1 : 0;
      case '>': return evaluate(node.a, env) > evaluate(node.b, env) ? 1 : 0;
      case '>=': return evaluate(node.a, env) >= evaluate(node.b, env) ? 1 : 0;
      case '==': return evaluate(node.a, env) === evaluate(node.b, env) ? 1 : 0;
      case '!=': return evaluate(node.a, env) !== evaluate(node.b, env) ? 1 : 0;
      case 'and': return evaluate(node.a, env) !== 0 && evaluate(node.b, env) !== 0 ? 1 : 0;
      case 'or': return evaluate(node.a, env) !== 0 || evaluate(node.b, env) !== 0 ? 1 : 0;
      case 'not': return evaluate(node.a, env) === 0 ? 1 : 0;
    }
    throw new Error('Node rumus tidak dikenal: ' + node.op);
  }

  var cache = Object.create(null);
  function run(src, env) {
    var ast = cache[src] || (cache[src] = parse(src));
    return evaluate(ast, env);
  }

  var api = { parse: parse, evaluate: evaluate, run: run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Formula = api;
})(typeof self !== 'undefined' ? self : this);
