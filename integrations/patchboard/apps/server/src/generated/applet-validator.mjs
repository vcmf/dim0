// Generated from webui/src/features/applet/compile; do not edit. Run node scripts/generate-jazz-applet-validator.mjs from webui.

// src/features/applet/render/chart/types.ts
var CHART_TYPES = ["bar", "line", "area", "pie", "doughnut", "scatter", "radar"];

// src/features/applet/interpreter/errors.ts
var AppletError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "AppletError";
  }
};

// src/features/applet/interpreter/safe-get.ts
var BLOCKED_KEYS = /* @__PURE__ */ new Set(["__proto__", "prototype", "constructor"]);
function safeGet(obj, key) {
  if (BLOCKED_KEYS.has(key)) {
    throw new AppletError(`forbidden property access: ${key}`);
  }
  if (obj == null) return void 0;
  if (typeof obj === "string") {
    if (key === "length") return obj.length;
    const i = Number(key);
    return Number.isInteger(i) && i >= 0 ? obj[i] : void 0;
  }
  if (Array.isArray(obj)) {
    if (key === "length") return obj.length;
    return own(obj, key);
  }
  if (typeof obj === "object") {
    return own(obj, key);
  }
  return void 0;
}
function own(obj, key) {
  return Object.hasOwn(obj, key) ? obj[key] : void 0;
}

// src/features/applet/interpreter/object-spread.ts
function copyOwnEnumerable(v, ctx, consumed) {
  const out = {};
  if (typeof v !== "object" || v === null) return out;
  const keys = Object.keys(v);
  ctx.budget.checkArray(keys.length);
  for (const k of keys) {
    if (BLOCKED_KEYS.has(k)) continue;
    if (consumed?.has(k)) continue;
    out[k] = v[k];
  }
  return out;
}

// src/features/applet/interpreter/bind-pattern.ts
function bindPattern(pattern, value, target, evalEnv, ctx, depth) {
  ctx.budget.tick();
  ctx.budget.checkDepth(depth);
  const d = depth + 1;
  switch (pattern.type) {
    case "Identifier":
      target.set(pattern.name, value);
      return;
    case "AssignmentPattern": {
      const resolved = value === void 0 ? evalExpr(pattern.right, evalEnv, ctx, d) : value;
      bindPattern(pattern.left, resolved, target, evalEnv, ctx, d);
      return;
    }
    case "ArrayPattern": {
      const arr = Array.isArray(value) ? value : [];
      pattern.elements.forEach((el, i) => {
        if (el === null) return;
        if (el.type === "RestElement") {
          bindPattern(el.argument, arr.slice(i), target, evalEnv, ctx, d);
        } else {
          bindPattern(el, arr[i], target, evalEnv, ctx, d);
        }
      });
      return;
    }
    case "ObjectPattern": {
      const consumed = /* @__PURE__ */ new Set();
      for (const prop of pattern.properties) {
        if (prop.type === "RestElement") {
          bindPattern(prop.argument, copyOwnEnumerable(value, ctx, consumed), target, evalEnv, ctx, d);
          continue;
        }
        const key = propKey(prop.key, prop.computed, evalEnv, ctx, d);
        consumed.add(key);
        bindPattern(prop.value, safeGet(value, key), target, evalEnv, ctx, d);
      }
      return;
    }
    default:
      throw new AppletError(`unsupported pattern: ${pattern.type}`);
  }
}
function propKey(key, computed, evalEnv, ctx, depth) {
  let name;
  if (computed) name = String(evalExpr(key, evalEnv, ctx, depth));
  else if (key.type === "Identifier") name = key.name;
  else if (key.type === "Literal") name = String(key.value);
  else throw new AppletError("unsupported destructuring key");
  if (BLOCKED_KEYS.has(name)) {
    throw new AppletError(`forbidden destructuring key: ${name}`);
  }
  return name;
}

// src/features/applet/interpreter/budget.ts
var LIMITS = {
  ops: 1e5,
  // total node visits per evaluation
  depth: 64,
  // max expression / recursion depth
  arrayLen: 1e4,
  // max input length for any array method
  stringLen: 1e5
  // max result length for repeat / padStart / padEnd
};
var Budget = class {
  ops = 0;
  /** Spend one operation; throws once the op ceiling is crossed. */
  tick() {
    if (++this.ops > LIMITS.ops) {
      throw new AppletError("budget exceeded: too many operations");
    }
  }
  // Throw if the current expression/recursion depth exceeds the cap.
  checkDepth(depth) {
    if (depth > LIMITS.depth) {
      throw new AppletError("budget exceeded: expression nested too deep");
    }
  }
  // Throw if an array (method input or growable output) exceeds the length cap.
  checkArray(len) {
    if (len > LIMITS.arrayLen) {
      throw new AppletError(`budget exceeded: array length ${len} > ${LIMITS.arrayLen}`);
    }
  }
  // Throw if a constructed string (repeat/padStart/padEnd) exceeds the length cap.
  checkString(len) {
    if (len > LIMITS.stringLen) {
      throw new AppletError(`budget exceeded: string length ${len} > ${LIMITS.stringLen}`);
    }
  }
};

// src/lib/utils.ts
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// src/features/applet/interpreter/globals.ts
var NS = /* @__PURE__ */ Symbol("applet.namespace");
function makeNamespace(name) {
  return { [NS]: name };
}
function namespaceName(v) {
  return typeof v === "object" && v !== null && NS in v ? v[NS] : void 0;
}
var NAMESPACE_NAMES = /* @__PURE__ */ new Set(["Math", "Object", "Array", "Number", "String", "Boolean"]);
var COERCIONS = {
  Number: (x) => Number(x),
  String: (x) => String(x),
  Boolean: (x) => Boolean(x)
};
var HELPERS = {
  cn: (...args) => cn(...args)
};
function num(x) {
  return typeof x === "number" ? x : Number(x);
}
function plainObj(o) {
  return typeof o === "object" && o !== null ? o : {};
}
var NAMESPACE_METHODS = {
  Math: {
    abs: (x) => Math.abs(num(x)),
    min: (...a) => Math.min(...a.map(num)),
    max: (...a) => Math.max(...a.map(num)),
    round: (x) => Math.round(num(x)),
    floor: (x) => Math.floor(num(x)),
    ceil: (x) => Math.ceil(num(x)),
    sqrt: (x) => Math.sqrt(num(x)),
    cbrt: (x) => Math.cbrt(num(x)),
    pow: (x, y) => Math.pow(num(x), num(y)),
    sign: (x) => Math.sign(num(x)),
    trunc: (x) => Math.trunc(num(x)),
    hypot: (...a) => Math.hypot(...a.map(num)),
    log: (x) => Math.log(num(x))
  },
  Object: {
    keys: (o) => Object.keys(plainObj(o)),
    values: (o) => Object.values(plainObj(o)),
    entries: (o) => Object.entries(plainObj(o))
  },
  Array: {
    isArray: (x) => Array.isArray(x)
  },
  Number: {
    isFinite: (x) => Number.isFinite(x),
    isInteger: (x) => Number.isInteger(x)
  }
};
var HOF_ARRAY_METHODS = /* @__PURE__ */ new Set([
  "map",
  "filter",
  "find",
  "findIndex",
  "some",
  "every",
  "reduce",
  "flatMap",
  "sort"
]);
var PLAIN_ARRAY_METHODS = /* @__PURE__ */ new Set([
  "includes",
  "indexOf",
  "lastIndexOf",
  "slice",
  "at",
  "concat",
  "join",
  "flat"
]);
var STRING_METHODS = /* @__PURE__ */ new Set([
  "toUpperCase",
  "toLowerCase",
  "slice",
  "substring",
  "includes",
  "indexOf",
  "startsWith",
  "endsWith",
  "split",
  "trim",
  "padStart",
  "padEnd",
  "replace",
  "repeat",
  "at",
  "charAt"
]);
var NUMBER_METHODS = /* @__PURE__ */ new Set(["toFixed", "toString"]);

// src/features/applet/interpreter/scopes.ts
var SCOPE_NAMES = ["state", "data", "derived"];
function isScopeName(name) {
  return SCOPE_NAMES.includes(name);
}

// src/features/applet/interpreter/eval-expr.ts
function makeCtx() {
  return { budget: new Budget() };
}
function evalExpr(node, env, ctx, depth = 0) {
  ctx.budget.tick();
  ctx.budget.checkDepth(depth);
  const d = depth + 1;
  switch (node.type) {
    case "Literal":
      return node.value;
    case "Identifier":
      return resolveIdent(node.name, env);
    case "TemplateLiteral": {
      let out = "";
      node.quasis.forEach((q, i) => {
        out += q.value.cooked ?? "";
        if (i < node.expressions.length) out += String(evalExpr(node.expressions[i], env, ctx, d));
      });
      return out;
    }
    case "ArrayExpression": {
      const out = [];
      for (const el of node.elements) {
        if (el === null) {
          out.push(void 0);
        } else if (el.type === "SpreadElement") {
          out.push(...spread(el, env, ctx, d));
        } else {
          out.push(evalExpr(el, env, ctx, d));
        }
      }
      return out;
    }
    case "ObjectExpression": {
      const out = {};
      for (const p of node.properties) {
        if (p.type === "SpreadElement") {
          Object.assign(out, copyOwnEnumerable(evalExpr(p.argument, env, ctx, d), ctx));
          continue;
        }
        const key = p.computed ? String(evalExpr(p.key, env, ctx, d)) : keyName(p.key);
        if (BLOCKED_KEYS.has(key)) throw new AppletError(`forbidden object key: ${key}`);
        out[key] = evalExpr(p.value, env, ctx, d);
      }
      return out;
    }
    case "UnaryExpression": {
      if (node.operator === "typeof") {
        if (node.argument.type === "Identifier" && !isBound(node.argument.name, env)) return "undefined";
        return typeof evalExpr(node.argument, env, ctx, d);
      }
      const x = evalExpr(node.argument, env, ctx, d);
      switch (node.operator) {
        case "!":
          return !truthy(x);
        case "-":
          return -num(x);
        case "+":
          return +num(x);
        case "~":
          return ~num(x);
        default:
          throw new AppletError(`unsupported unary operator: ${node.operator}`);
      }
    }
    case "BinaryExpression":
      return evalBinary(node.operator, evalExpr(node.left, env, ctx, d), evalExpr(node.right, env, ctx, d));
    case "LogicalExpression": {
      const l = evalExpr(node.left, env, ctx, d);
      switch (node.operator) {
        case "&&":
          return truthy(l) ? evalExpr(node.right, env, ctx, d) : l;
        case "||":
          return truthy(l) ? l : evalExpr(node.right, env, ctx, d);
        case "??":
          return l === null || l === void 0 ? evalExpr(node.right, env, ctx, d) : l;
        default:
          throw new AppletError(`unsupported logical operator: ${node.operator}`);
      }
    }
    case "ConditionalExpression":
      return truthy(evalExpr(node.test, env, ctx, d)) ? evalExpr(node.consequent, env, ctx, d) : evalExpr(node.alternate, env, ctx, d);
    case "MemberExpression":
      return evalMember(node, env, ctx, d);
    case "CallExpression":
      return evalCall(node, env, ctx, d);
    case "ArrowFunctionExpression":
      throw new AppletError("arrow functions are allowed only as array-method arguments");
    default:
      throw new AppletError(`unsupported expression: ${node.type}`);
  }
}
function truthy(x) {
  return Boolean(x);
}
function native(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof AppletError) throw e;
    throw new AppletError(e instanceof Error ? e.message : String(e));
  }
}
function isBound(name, env) {
  return env.has(name) || NAMESPACE_NAMES.has(name) || Object.hasOwn(COERCIONS, name);
}
function keyName(key) {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal") return String(key.value);
  throw new AppletError("unsupported object key");
}
function resolveIdent(name, env) {
  if (env.has(name)) return env.get(name);
  if (NAMESPACE_NAMES.has(name) || Object.hasOwn(COERCIONS, name)) return makeNamespace(name);
  throw new AppletError(undefinedRefMessage(name));
}
function undefinedRefMessage(name) {
  if (isScopeName(name)) {
    return `undefined reference: ${name} \u2014 reference scope values by their bare name (e.g. \`foo\`, not \`${name}.foo\`); \`${name}\` is not a namespace object`;
  }
  return `undefined reference: ${name}`;
}
function evalBinary(op, l, r) {
  switch (op) {
    case "+":
      return typeof l === "string" || typeof r === "string" ? String(l) + String(r) : num(l) + num(r);
    case "-":
      return num(l) - num(r);
    case "*":
      return num(l) * num(r);
    case "/":
      return num(l) / num(r);
    case "%":
      return num(l) % num(r);
    case "**":
      return num(l) ** num(r);
    case "===":
      return l === r;
    case "!==":
      return l !== r;
    case "==":
      return l == r;
    case "!=":
      return l != r;
    case "<":
      return l < r;
    case "<=":
      return l <= r;
    case ">":
      return l > r;
    case ">=":
      return l >= r;
    case "&":
      return num(l) & num(r);
    case "|":
      return num(l) | num(r);
    case "^":
      return num(l) ^ num(r);
    case "<<":
      return num(l) << num(r);
    case ">>":
      return num(l) >> num(r);
    case ">>>":
      return num(l) >>> num(r);
    default:
      throw new AppletError(`unsupported binary operator: ${op}`);
  }
}
function evalMember(node, env, ctx, d) {
  const obj = evalExpr(node.object, env, ctx, d);
  if (node.optional && (obj === null || obj === void 0)) return void 0;
  const key = node.computed ? String(evalExpr(node.property, env, ctx, d)) : node.property.name;
  return safeGet(obj, key);
}
function evalCall(node, env, ctx, d) {
  const callee = node.callee;
  if (callee.type === "Identifier") {
    const name = callee.name;
    if (!env.has(name)) {
      if (Object.hasOwn(COERCIONS, name)) return COERCIONS[name](...evalArgs(node.arguments, env, ctx, d));
      if (Object.hasOwn(HELPERS, name)) return HELPERS[name](...evalArgs(node.arguments, env, ctx, d));
    }
    throw new AppletError(`call to non-whitelisted function: ${name}`);
  }
  if (callee.type === "MemberExpression") {
    const recv = evalExpr(callee.object, env, ctx, d);
    if (callee.optional && (recv === null || recv === void 0)) return void 0;
    const method = callee.computed ? String(evalExpr(callee.property, env, ctx, d)) : callee.property.name;
    if (BLOCKED_KEYS.has(method)) throw new AppletError(`forbidden method: ${method}`);
    const ns = namespaceName(recv);
    if (ns) {
      const table = Object.hasOwn(NAMESPACE_METHODS, ns) ? NAMESPACE_METHODS[ns] : void 0;
      const fn = table && Object.hasOwn(table, method) ? table[method] : void 0;
      if (!fn) throw new AppletError(`unknown ${ns} method: ${method}`);
      const args = evalArgs(node.arguments, env, ctx, d);
      return native(() => fn(...args));
    }
    return native(() => callValueMethod(recv, method, node.arguments, env, ctx, d));
  }
  throw new AppletError("unsupported call target");
}
function evalArgs(args, env, ctx, d) {
  const out = [];
  for (const a of args) {
    if (a.type === "SpreadElement") out.push(...spread(a, env, ctx, d));
    else out.push(evalExpr(a, env, ctx, d));
  }
  return out;
}
function spread(node, env, ctx, d) {
  const v = evalExpr(node.argument, env, ctx, d);
  if (!Array.isArray(v)) throw new AppletError("spread of a non-array value");
  ctx.budget.checkArray(v.length);
  return v;
}
function makeClosure(node, env, ctx, d) {
  if (!node || node.type !== "ArrowFunctionExpression") {
    throw new AppletError("this method requires an arrow function argument");
  }
  const arrow = node;
  const child = new Map(env);
  return (...args) => {
    ctx.budget.tick();
    arrow.params.forEach((p, i) => bindPattern(p, args[i], child, child, ctx, d));
    return evalExpr(arrow.body, child, ctx, d);
  };
}
function callValueMethod(recv, method, args, env, ctx, d) {
  if (Array.isArray(recv)) {
    if (!HOF_ARRAY_METHODS.has(method) && !PLAIN_ARRAY_METHODS.has(method)) {
      throw new AppletError(`unknown array method: ${method}`);
    }
    return callArrayMethod(recv, method, args, env, ctx, d);
  }
  if (typeof recv === "string") {
    if (!STRING_METHODS.has(method)) throw new AppletError(`unknown string method: ${method}`);
    return callStringMethod(recv, method, evalArgs(args, env, ctx, d), ctx);
  }
  if (typeof recv === "number") {
    if (!NUMBER_METHODS.has(method)) throw new AppletError(`unknown number method: ${method}`);
    return callNumberMethod(recv, method, evalArgs(args, env, ctx, d));
  }
  throw new AppletError(`cannot call method ${method} on this value`);
}
function callArrayMethod(recv, method, args, env, ctx, d) {
  ctx.budget.checkArray(recv.length);
  if (PLAIN_ARRAY_METHODS.has(method)) {
    const a = evalArgs(args, env, ctx, d);
    switch (method) {
      case "includes":
        return recv.includes(a[0]);
      case "indexOf":
        return recv.indexOf(a[0]);
      case "lastIndexOf":
        return recv.lastIndexOf(a[0]);
      case "slice":
        return recv.slice(a[0], a[1]);
      case "at":
        return recv.at(a[0]);
      case "join":
        return recv.join(a[0]);
      case "flat": {
        const out = recv.flat(a[0]);
        ctx.budget.checkArray(out.length);
        return out;
      }
      case "concat":
        return concatBounded(recv, a, ctx);
      default:
        throw new AppletError(`unknown array method: ${method}`);
    }
  }
  if (method === "sort") {
    const copy = recv.slice();
    if (args.length === 0) return copy.sort(defaultCompare);
    const cmp = makeClosure(args[0], env, ctx, d);
    return copy.sort((x, y) => num(cmp(x, y)));
  }
  if (method === "reduce") {
    const cb2 = makeClosure(args[0], env, ctx, d);
    const init = evalArgs(args.slice(1), env, ctx, d);
    return init.length ? recv.reduce((acc, v, i) => cb2(acc, v, i), init[0]) : recv.reduce((acc, v, i) => cb2(acc, v, i));
  }
  const cb = makeClosure(args[0], env, ctx, d);
  switch (method) {
    case "map":
      return recv.map((v, i) => cb(v, i));
    case "filter":
      return recv.filter((v, i) => truthy(cb(v, i)));
    case "find":
      return recv.find((v, i) => truthy(cb(v, i)));
    case "findIndex":
      return recv.findIndex((v, i) => truthy(cb(v, i)));
    case "some":
      return recv.some((v, i) => truthy(cb(v, i)));
    case "every":
      return recv.every((v, i) => truthy(cb(v, i)));
    case "flatMap":
      return flatMapBounded(recv, cb, ctx);
    default:
      throw new AppletError(`unknown array method: ${method}`);
  }
}
function concatBounded(recv, args, ctx) {
  const out = recv.slice();
  for (const x of args) {
    const items = Array.isArray(x) ? x : [x];
    for (const it of items) {
      ctx.budget.checkArray(out.length + 1);
      out.push(it);
    }
  }
  return out;
}
function flatMapBounded(recv, cb, ctx) {
  const out = [];
  recv.forEach((v, i) => {
    const r = cb(v, i);
    const items = Array.isArray(r) ? r : [r];
    for (const it of items) {
      ctx.budget.checkArray(out.length + 1);
      out.push(it);
    }
  });
  return out;
}
function defaultCompare(a, b) {
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
function callStringMethod(recv, method, a, ctx) {
  switch (method) {
    case "toUpperCase":
      return recv.toUpperCase();
    case "toLowerCase":
      return recv.toLowerCase();
    case "slice":
      return recv.slice(a[0], a[1]);
    case "substring":
      return recv.substring(a[0], a[1]);
    case "includes":
      return recv.includes(String(a[0]));
    case "indexOf":
      return recv.indexOf(String(a[0]));
    case "startsWith":
      return recv.startsWith(String(a[0]));
    case "endsWith":
      return recv.endsWith(String(a[0]));
    case "split":
      return recv.split(a[0]);
    case "trim":
      return recv.trim();
    case "at":
      return recv.at(a[0]);
    case "charAt":
      return recv.charAt(a[0]);
    case "padStart": {
      const n = a[0];
      ctx.budget.checkString(n);
      return recv.padStart(n, a[1]);
    }
    case "padEnd": {
      const n = a[0];
      ctx.budget.checkString(n);
      return recv.padEnd(n, a[1]);
    }
    case "repeat": {
      const n = Math.max(0, Number(a[0]));
      ctx.budget.checkString(recv.length * n);
      return recv.repeat(n);
    }
    case "replace": {
      if (a[0] instanceof RegExp) throw new AppletError("regular expressions are not allowed");
      return recv.replace(String(a[0]), String(a[1]));
    }
    default:
      throw new AppletError(`unknown string method: ${method}`);
  }
}
function callNumberMethod(recv, method, a) {
  switch (method) {
    case "toFixed":
      return recv.toFixed(a[0]);
    case "toString":
      return recv.toString(a[0]);
    default:
      throw new AppletError(`unknown number method: ${method}`);
  }
}

// src/features/applet/interpreter/path.ts
function splitAndCheckPath(path) {
  const segments = path.split(".");
  for (const seg of segments) {
    if (seg === "") return { error: `invalid path "${path}" \u2014 empty segment` };
    if (BLOCKED_KEYS.has(seg)) return { error: `forbidden path segment '${seg}' in "${path}"` };
  }
  return { segments };
}

// src/features/applet/compile/dry-eval.ts
var ARRAY_PROPS = {
  Graph: ["nodes", "edges"],
  Map: ["data", "markers"]
};
var SmokeFail = class extends Error {
};
function smokeTestApplet(tree) {
  const state = { ...tree.scopes.state ?? {} };
  const data = tree.scopes.data ?? {};
  const derived = {};
  const derivedEnv = buildEnv(state, data, {});
  for (const [name, expr] of Object.entries(tree.scopes.derived ?? {})) {
    try {
      derived[name] = evalExpr(expr, derivedEnv, makeCtx());
    } catch (e) {
      return { ok: false, message: `the \`derived\` value \`${name}\` fails to evaluate: ${errText(e)}` };
    }
  }
  const env = buildEnv(state, data, derived);
  try {
    walk(tree.root, env);
  } catch (e) {
    if (e instanceof SmokeFail) return { ok: false, message: e.message };
    return { ok: false, message: `the applet throws while rendering: ${errText(e)}` };
  }
  return { ok: true };
}
function walk(node, env) {
  switch (node.k) {
    case "txt":
      if (node.x) evalExpr(node.x, env, makeCtx());
      return;
    case "el":
      walkElement(node, env);
      return;
    case "cond": {
      const branch = evalExpr(node.test, env, makeCtx()) ? node.then : node.else;
      if (branch) walk(branch, env);
      return;
    }
    case "list": {
      const src = evalExpr(node.src, env, makeCtx());
      if (Array.isArray(src) && src.length > 0) {
        const childEnv = new Map(env);
        childEnv.set(node.item, src[0]);
        if (node.index) childEnv.set(node.index, 0);
        walk(node.tpl, childEnv);
      }
      return;
    }
  }
}
function walkElement(node, env) {
  const bound = {};
  if (node.bind) {
    for (const [name, expr] of Object.entries(node.bind)) {
      bound[name] = evalExpr(expr, env, makeCtx());
    }
  }
  if (node.tag === "Chart") checkChart(node, bound);
  const arrayProps = ARRAY_PROPS[node.tag];
  if (arrayProps) {
    for (const prop of arrayProps) {
      const isBound2 = node.bind ? prop in node.bind : false;
      const isLiteral = node.props ? prop in node.props : false;
      if (!isBound2 && !isLiteral) continue;
      const value = isBound2 ? bound[prop] : node.props[prop];
      if (value != null && !Array.isArray(value)) {
        throw new SmokeFail(
          `<${node.tag}> prop \`${prop}\` must be an array, but it evaluates to ${typeName(value)} on the initial state. Initialize it as an array (e.g. a \`data\`/\`state\` array literal) so the applet renders instead of throwing.`
        );
      }
    }
  }
  if (node.children) for (const child of node.children) walk(child, env);
}
function checkChart(node, bound) {
  const resolve = (name) => {
    if (node.bind && name in node.bind) return { present: true, value: bound[name] };
    if (node.props && name in node.props) return { present: true, value: node.props[name] };
    return { present: false, value: void 0 };
  };
  const type = resolve("type");
  if (!type.present) {
    throw new SmokeFail(`<Chart> needs a \`type\` \u2014 one of ${CHART_TYPES.join(", ")}. e.g. \`<Chart type="bar" data={{ labels, datasets: [{ data }] }} />\`.`);
  }
  if (type.value != null && !(typeof type.value === "string" && CHART_TYPES.includes(type.value))) {
    throw new SmokeFail(`<Chart> \`type\` must be one of ${CHART_TYPES.join(", ")} \u2014 got ${JSON.stringify(type.value)}.`);
  }
  const data = resolve("data");
  if (!data.present || data.value == null) return;
  const d = data.value;
  if (Array.isArray(d)) {
    throw new SmokeFail(
      `<Chart> \`data\` must be an object \`{ labels, datasets: [{ data: [...] }] }\`, not a top-level array. Every type \u2014 pie/doughnut included \u2014 uses that same shape (no per-slice \`{ name, value }\` objects).`
    );
  }
  if (typeof d !== "object") {
    throw new SmokeFail(`<Chart> \`data\` must be an object \`{ labels, datasets: [{ data: [...] }] }\`, but it evaluates to ${typeName(d)}.`);
  }
  const dObj = d;
  if (!("datasets" in dObj) || dObj.datasets != null && !Array.isArray(dObj.datasets)) {
    throw new SmokeFail(
      `<Chart> \`data\` needs a \`datasets\` array: \`data={{ labels: [...], datasets: [{ data: [...] }] }}\`. Put the numbers under \`datasets[].data\`, not directly on \`data\`.`
    );
  }
  const datasets = dObj.datasets;
  if (datasets == null) return;
  datasets.forEach((ds, i) => {
    if (ds == null || typeof ds !== "object" || Array.isArray(ds)) {
      throw new SmokeFail(`<Chart> dataset ${i} must be an object like \`{ label: "Sales", data: [10, 20, 30] }\`, but it is ${typeName(ds)}.`);
    }
    const dsObj = ds;
    if (!("data" in dsObj)) {
      throw new SmokeFail(
        `<Chart> dataset ${i} has no \`data\` array \u2014 put the numbers under \`data\`: \`{ data: [10, 20, 30] }\`. Even pie/doughnut use this; a \`{ name, value }\` per-slice object is the old shape.`
      );
    }
    if (dsObj.data != null && !Array.isArray(dsObj.data)) {
      throw new SmokeFail(`<Chart> dataset ${i}'s \`data\` must be an array (e.g. \`[10, 20, 30]\`), but it is ${typeName(dsObj.data)}.`);
    }
  });
}
function buildEnv(state, data, derived) {
  return new Map([...Object.entries(data), ...Object.entries(state), ...Object.entries(derived)]);
}
function typeName(value) {
  if (value === null) return "null";
  if (value === void 0) return "undefined";
  if (Array.isArray(value)) return "an array";
  const t = typeof value;
  return `${t === "object" ? "an" : "a"} ${t}`;
}
function errText(e) {
  return e instanceof Error ? e.message : String(e);
}

// src/features/applet/compile/errors.ts
var CompileError = class extends Error {
  line;
  column;
  constructor(message, loc) {
    super(message);
    this.name = "CompileError";
    this.line = loc?.line;
    this.column = loc?.column;
  }
};

// src/features/applet/compile/parse.ts
import { Parser } from "acorn";
import jsx from "acorn-jsx";
var JsxParser = Parser.extend(jsx());
function parseSource(source) {
  try {
    return JsxParser.parse(source, {
      ecmaVersion: 2022,
      sourceType: "module",
      locations: true
    });
  } catch (e) {
    const err2 = e;
    throw new CompileError(err2.message ?? "syntax error", err2.loc);
  }
}
function locOf(node) {
  return node.loc?.start;
}

// src/features/applet/registry.ts
var COMPONENTS = /* @__PURE__ */ new Set([
  "Card",
  "CardHeader",
  "CardTitle",
  "CardContent",
  "CardFooter",
  "Button",
  "Chart",
  "Graph",
  "Map",
  "Table"
]);
var INTRINSICS = /* @__PURE__ */ new Set([
  "div",
  "span",
  "p",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "b",
  "i",
  "em",
  "strong",
  "small",
  "code",
  "pre",
  "kbd",
  "br",
  "hr",
  "img",
  "input",
  "textarea",
  "select",
  "option",
  "label",
  "button"
]);
var EVENT_HANDLERS = /* @__PURE__ */ new Set([
  "onClick",
  "onChange",
  "onInput",
  "onKeyDown",
  "onKeyUp",
  "onSubmit",
  "onBlur",
  "onFocus"
]);
var ACTION_VERBS = /* @__PURE__ */ new Set(["set", "toggle", "append", "toast", "batch"]);
var FORBIDDEN_ATTRS = /* @__PURE__ */ new Set(["style", "dangerouslySetInnerHTML"]);
function isKnownTag(tag) {
  return COMPONENTS.has(tag) || INTRINSICS.has(tag);
}

// src/features/applet/compile/validate-expr.ts
var VALUE_METHODS = /* @__PURE__ */ new Set([
  ...HOF_ARRAY_METHODS,
  ...PLAIN_ARRAY_METHODS,
  ...STRING_METHODS,
  ...NUMBER_METHODS
]);
var UNARY_OPS = /* @__PURE__ */ new Set(["!", "-", "+", "~", "typeof"]);
var BINARY_OPS = /* @__PURE__ */ new Set([
  "+",
  "-",
  "*",
  "/",
  "%",
  "**",
  "==",
  "!=",
  "===",
  "!==",
  "<",
  "<=",
  ">",
  ">=",
  "&",
  "|",
  "^",
  "<<",
  ">>",
  ">>>"
]);
var LOGICAL_OPS = /* @__PURE__ */ new Set(["&&", "||", "??"]);
function validateExpr(node) {
  return vExpr(node, false);
}
function err(message, node) {
  return new CompileError(message, locOf(node));
}
function vExpr(node, allowArrow) {
  switch (node.type) {
    case "Literal":
      return vLiteral(node);
    case "Identifier":
      return { type: "Identifier", name: node.name };
    case "TemplateLiteral":
      return vTemplate(node);
    case "ArrayExpression":
      return { type: "ArrayExpression", elements: vElements(node.elements) };
    case "ObjectExpression":
      return { type: "ObjectExpression", properties: vObjectProps(node.properties) };
    case "UnaryExpression": {
      const op = node.operator;
      if (!UNARY_OPS.has(op)) throw err(`operator '${op}' is not allowed`, node);
      return { type: "UnaryExpression", operator: op, argument: vExpr(node.argument, false), prefix: true };
    }
    case "BinaryExpression": {
      const op = node.operator;
      if (!BINARY_OPS.has(op)) throw err(`operator '${op}' is not allowed`, node);
      return { type: "BinaryExpression", operator: op, left: vExpr(node.left, false), right: vExpr(node.right, false) };
    }
    case "LogicalExpression": {
      const op = node.operator;
      if (!LOGICAL_OPS.has(op)) throw err(`operator '${op}' is not allowed`, node);
      return { type: "LogicalExpression", operator: op, left: vExpr(node.left, false), right: vExpr(node.right, false) };
    }
    case "ConditionalExpression":
      return {
        type: "ConditionalExpression",
        test: vExpr(node.test, false),
        consequent: vExpr(node.consequent, false),
        alternate: vExpr(node.alternate, false)
      };
    case "MemberExpression":
      return vMember(node);
    case "CallExpression":
      return vCall(node);
    case "ChainExpression":
      return vExpr(node.expression, allowArrow);
    case "ArrowFunctionExpression":
      if (!allowArrow) throw err("arrow functions are only allowed as array-method arguments (e.g. .map, .filter)", node);
      return vArrow(node);
    default:
      throw err(`${node.type} is not allowed in an applet expression`, node);
  }
}
function vLiteral(node) {
  if (node.regex) throw err("regular expressions are not allowed", node);
  if (typeof node.value === "bigint") throw err("bigint literals are not allowed", node);
  return { type: "Literal", value: node.value };
}
function vTemplate(node) {
  const quasis = node.quasis.map((q) => ({
    value: { cooked: q.value.cooked ?? "" }
  }));
  const expressions = node.expressions.map((e) => vExpr(e, false));
  return { type: "TemplateLiteral", quasis, expressions };
}
function vElements(list) {
  return list.map((el) => {
    if (el === null) return null;
    if (el.type === "SpreadElement") return { type: "SpreadElement", argument: vExpr(el.argument, false) };
    return vExpr(el, false);
  });
}
function vObjectProps(list) {
  return list.map((p) => {
    if (p.type === "SpreadElement") return { type: "SpreadElement", argument: vExpr(p.argument, false) };
    if (p.type !== "Property") throw err(`${p.type} is not allowed in an object literal`, p);
    if (p.kind !== "init") throw err("object getters/setters are not allowed", p);
    if (p.method) throw err("object methods are not allowed", p);
    const computed = Boolean(p.computed);
    return { type: "Property", key: vKey(p.key, computed), value: vExpr(p.value, false), computed, kind: "init" };
  });
}
function vKey(key, computed) {
  if (computed) return vExpr(key, false);
  if (key.type === "Identifier") {
    if (BLOCKED_KEYS.has(key.name)) throw err(`forbidden key: ${key.name}`, key);
    return { type: "Identifier", name: key.name };
  }
  if (key.type === "Literal") {
    if (BLOCKED_KEYS.has(String(key.value))) throw err(`forbidden key: ${key.value}`, key);
    return { type: "Literal", value: key.value };
  }
  throw err("unsupported object key", key);
}
function vMember(node) {
  const object = vExpr(node.object, false);
  const computed = Boolean(node.computed);
  const optional = Boolean(node.optional);
  if (computed) {
    const prop2 = node.property;
    if (prop2.type === "Literal" && typeof prop2.value === "string" && BLOCKED_KEYS.has(prop2.value)) {
      throw err(`forbidden property access: ${prop2.value}`, prop2);
    }
    return { type: "MemberExpression", object, property: vExpr(prop2, false), computed, optional };
  }
  const prop = node.property;
  if (prop.type !== "Identifier") throw err("unsupported member access", prop);
  if (BLOCKED_KEYS.has(prop.name)) throw err(`forbidden property access: ${prop.name}`, prop);
  return { type: "MemberExpression", object, property: { type: "Identifier", name: prop.name }, computed, optional };
}
function vCall(node) {
  const callee = node.callee;
  if (callee.type === "Identifier") {
    const name = callee.name;
    if (!Object.hasOwn(COERCIONS, name) && !Object.hasOwn(HELPERS, name)) {
      throw err(`'${name}' is not a callable function \u2014 only Number/String/Boolean, cn, or a method call`, callee);
    }
  } else if (callee.type === "MemberExpression") {
    if (callee.computed) {
      throw err("call methods by name (e.g. .map(\u2026)), not with a computed key", callee);
    }
    const obj = callee.object;
    const prop = callee.property;
    const name = prop.name;
    if (prop.type === "Identifier" && !BLOCKED_KEYS.has(name)) {
      if (obj.type === "Identifier" && NAMESPACE_NAMES.has(obj.name)) {
        const table = NAMESPACE_METHODS[obj.name];
        if (!table || !Object.hasOwn(table, name)) throw err(`${obj.name}.${name}() is not available in an applet`, prop);
      } else if (!VALUE_METHODS.has(name)) {
        throw err(`method '.${name}()' is not available in an applet`, prop);
      }
    }
  } else {
    throw err("only method calls and whitelisted functions may be called", callee);
  }
  const args = node.arguments.map((a) => {
    if (a.type === "SpreadElement") return { type: "SpreadElement", argument: vExpr(a.argument, false) };
    return vExpr(a, true);
  });
  return { type: "CallExpression", callee: vExpr(callee, false), arguments: args, optional: Boolean(node.optional) };
}
function vArrow(node) {
  if (node.async) throw err("async arrow functions are not allowed", node);
  const params = node.params.map(vPattern);
  const body = node.body;
  if (body.type === "BlockStatement") throw err("arrow bodies must be a single expression (no { \u2026 } block)", body);
  return { type: "ArrowFunctionExpression", params, body: vExpr(body, false) };
}
function vPattern(node) {
  switch (node.type) {
    case "Identifier":
      return { type: "Identifier", name: node.name };
    case "ObjectPattern":
      return { type: "ObjectPattern", properties: node.properties.map(vPatternProp) };
    case "ArrayPattern":
      return { type: "ArrayPattern", elements: node.elements.map((e) => e === null ? null : vPattern(e)) };
    case "AssignmentPattern":
      return { type: "AssignmentPattern", left: vPattern(node.left), right: vExpr(node.right, false) };
    case "RestElement":
      return { type: "RestElement", argument: vPattern(node.argument) };
    default:
      throw err(`unsupported parameter pattern: ${node.type}`, node);
  }
}
function vPatternProp(node) {
  if (node.type === "RestElement") return { type: "RestElement", argument: vPattern(node.argument) };
  if (node.type !== "Property") throw err(`${node.type} is not allowed in a destructuring pattern`, node);
  const computed = Boolean(node.computed);
  return { type: "Property", key: vKey(node.key, computed), value: vPattern(node.value), computed, kind: "init" };
}

// src/features/applet/compile/compile-action.ts
function compileAction(node) {
  if (node.type === "LogicalExpression" && node.operator === "&&") {
    return { guard: validateExpr(node.left), then: compileAction(node.right) };
  }
  if (node.type === "ConditionalExpression") {
    return {
      guard: validateExpr(node.test),
      then: compileAction(node.consequent),
      else: compileAction(node.alternate)
    };
  }
  if (node.type === "CallExpression") return compileVerb(node);
  throw new CompileError(
    "an event handler must be an action \u2014 set/toggle/append/toast/batch, optionally guarded with `cond && \u2026` or `cond ? \u2026 : \u2026`",
    locOf(node)
  );
}
function compileVerb(node) {
  const callee = node.callee;
  if (callee.type !== "Identifier") throw new CompileError("unknown action", locOf(node));
  const verb = callee.name;
  if (!ACTION_VERBS.has(verb)) {
    throw new CompileError(`unknown action '${verb}' \u2014 use set / toggle / append / toast / batch`, locOf(node));
  }
  const args = node.arguments;
  switch (verb) {
    case "set":
      return { do: "set", path: staticPath(args[0], node), arg: validateExpr(requireArg(args[1], node, "set(path, value)")) };
    case "toggle":
      return { do: "toggle", path: staticPath(args[0], node) };
    case "append":
      return { do: "append", path: staticPath(args[0], node), arg: validateExpr(requireArg(args[1], node, "append(path, value)")) };
    case "toast":
      return { do: "toast", arg: validateExpr(requireArg(args[0], node, "toast(message)")), level: toastLevel(args[1]) };
    case "batch":
      return { do: "batch", actions: args.map(compileAction) };
    default:
      throw new CompileError(`unknown action '${verb}'`, locOf(node));
  }
}
function staticPath(node, at) {
  if (!node || node.type !== "Literal" || typeof node.value !== "string") {
    throw new CompileError(
      'an action path must be a static string literal (e.g. "count", "user.name"), not a computed value',
      locOf(node ?? at)
    );
  }
  const r = splitAndCheckPath(node.value);
  if ("error" in r) throw new CompileError(r.error, locOf(node));
  return node.value;
}
function toastLevel(node) {
  if (!node) return void 0;
  if (node.type === "Literal" && (node.value === "info" || node.value === "error")) return node.value;
  throw new CompileError('toast level must be "info" or "error"', locOf(node));
}
function requireArg(node, at, sig) {
  if (!node) throw new CompileError(`missing argument \u2014 expected ${sig}`, locOf(at));
  if (node.type === "SpreadElement") throw new CompileError("spread arguments are not allowed in actions", locOf(node));
  return node;
}

// src/features/applet/compile/transform.ts
var RESERVED_KEYS = /* @__PURE__ */ new Set([
  ...NAMESPACE_NAMES,
  ...Object.keys(COERCIONS),
  ...Object.keys(HELPERS),
  "$event"
]);
function transform(root) {
  if (root.type !== "JSXElement") {
    throw new CompileError("an applet must be a single <Widget> \u2026 </Widget> element", locOf(root));
  }
  const opening = root.openingElement;
  const name = jsxName(opening.name, root);
  if (name !== "Widget") throw new CompileError(`the root element must be <Widget>, not <${name}>`, locOf(root));
  const { scopes, persist } = readWidgetAttrs(opening.attributes);
  const kids = elementChildren(root.children);
  if (kids.length !== 1) throw new CompileError("<Widget> must wrap exactly one child element", locOf(root));
  const tree = { v: 1, scopes, root: compileNode(kids[0]) };
  if (persist) tree.persist = true;
  return tree;
}
function readWidgetAttrs(attrs) {
  const scopes = {};
  let persist = false;
  for (const attr of attrs) {
    if (attr.type !== "JSXAttribute") throw new CompileError("spread attributes are not allowed on <Widget>", locOf(attr));
    const an = jsxAttrName(attr);
    if (an === "persist") {
      if ((attr.value ?? null) !== null) throw new CompileError("`persist` is a boolean flag \u2014 write it bare, not persist={\u2026}", locOf(attr));
      persist = true;
    } else if (an === "state" || an === "data") {
      const lit = asLiteralJson(attrExpr(attr, an));
      if (!lit || typeof lit.value !== "object" || lit.value === null || Array.isArray(lit.value)) {
        throw new CompileError(`\`${an}\` must be a literal object, e.g. ${an}={{ count: 0 }}`, locOf(attr));
      }
      scopes[an] = lit.value;
    } else if (an === "derived") {
      scopes.derived = derivedObject(attrExpr(attr, an));
    } else {
      throw new CompileError(`unknown <Widget> attribute '${an}' (allowed: state, data, derived, persist)`, locOf(attr));
    }
  }
  checkScopeOverlap(scopes);
  return { scopes, persist };
}
function checkScopeOverlap(scopes) {
  const seen = /* @__PURE__ */ new Map();
  for (const which of SCOPE_NAMES) {
    const obj = scopes[which];
    if (!obj) continue;
    for (const key of Object.keys(obj)) {
      if (RESERVED_KEYS.has(key)) throw new CompileError(`'${key}' is a reserved name \u2014 it can't be a ${which} key`);
      const prev = seen.get(key);
      if (prev) throw new CompileError(`key '${key}' is defined in both ${prev} and ${which} \u2014 use one scope`);
      seen.set(key, which);
    }
  }
}
function derivedObject(node) {
  if (node.type !== "ObjectExpression") throw new CompileError("`derived` must be an object of expressions", locOf(node));
  const out = {};
  for (const p of node.properties) {
    if (p.type !== "Property" || p.computed) throw new CompileError("`derived` keys must be plain names", locOf(p));
    const key = keyName2(p.key);
    if (BLOCKED_KEYS.has(key)) throw new CompileError(`forbidden key: ${key}`, locOf(p.key));
    out[key] = validateExpr(p.value);
  }
  return out;
}
function compileNode(node) {
  if (node.type !== "JSXElement") throw new CompileError("expected an element here", locOf(node));
  const opening = node.openingElement;
  const tag = jsxName(opening.name, node);
  if (!isKnownTag(tag)) {
    throw new CompileError(`unknown component <${tag}> \u2014 not a known applet component or HTML element`, locOf(node));
  }
  const el = { k: "el", tag };
  const props = {};
  const bind = {};
  const on = {};
  for (const attr of opening.attributes) {
    if (attr.type === "JSXSpreadAttribute") throw new CompileError("spread attributes are not allowed", locOf(attr));
    const an = jsxAttrName(attr);
    if (FORBIDDEN_ATTRS.has(an)) throw new CompileError(`the '${an}' attribute is not allowed`, locOf(attr));
    if (/^on[A-Z]/.test(an)) {
      if (!EVENT_HANDLERS.has(an)) throw new CompileError(`event handler '${an}' is not allowed`, locOf(attr));
      on[an.slice(2).toLowerCase()] = compileAction(attrExpr(attr, an));
      continue;
    }
    const v = attrValue(attr);
    if (v.kind === "literal") props[an] = v.value;
    else bind[an] = v.expr;
  }
  if (Object.keys(props).length) el.props = props;
  if (Object.keys(bind).length) el.bind = bind;
  if (on && Object.keys(on).length) el.on = on;
  const children = compileChildren(node.children);
  if (children.length) el.children = children;
  return el;
}
function compileChildren(children) {
  const out = [];
  for (const child of children) {
    if (child.type === "JSXText") {
      const text = cleanJsxText(child.value);
      if (text === "") continue;
      out.push({ k: "txt", v: text });
    } else if (child.type === "JSXElement") {
      out.push(compileNode(child));
    } else if (child.type === "JSXExpressionContainer") {
      const node = compileChild(child.expression);
      if (node) out.push(node);
    } else if (child.type === "JSXFragment") {
      throw new CompileError("fragments <>\u2026</> are not supported \u2014 use a wrapper element", locOf(child));
    } else {
      throw new CompileError(`unsupported child: ${child.type}`, locOf(child));
    }
  }
  return out;
}
function compileChild(expr) {
  if (expr.type === "JSXEmptyExpression") return null;
  if (expr.type === "Literal" && (expr.value === null || expr.value === false || expr.value === true)) return null;
  if (expr.type === "JSXElement") return compileNode(expr);
  if (expr.type === "JSXFragment") throw new CompileError("fragments <>\u2026</> are not supported \u2014 use a wrapper element", locOf(expr));
  const list = asMapList(expr);
  if (list) return list;
  if (expr.type === "ConditionalExpression") {
    const thenNode = compileChild(expr.consequent);
    const elseNode = compileChild(expr.alternate);
    if (yieldsElement(thenNode) || yieldsElement(elseNode)) {
      const cond = { k: "cond", test: validateExpr(expr.test) };
      if (thenNode) cond.then = thenNode;
      if (elseNode) cond.else = elseNode;
      return cond;
    }
  }
  if (expr.type === "LogicalExpression" && expr.operator === "&&") {
    const right = compileChild(expr.right);
    if (yieldsElement(right)) {
      return { k: "cond", test: validateExpr(expr.left), then: right };
    }
  }
  const txt = { k: "txt", x: validateExpr(expr) };
  return txt;
}
function yieldsElement(node) {
  return node !== null && node.k !== "txt";
}
function asMapList(expr) {
  if (expr.type !== "CallExpression") return null;
  const callee = expr.callee;
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  if (callee.property.name !== "map") return null;
  const args = expr.arguments;
  if (args.length !== 1 || args[0].type !== "ArrowFunctionExpression") return null;
  const arrow = args[0];
  const tpl = compileChild(arrow.body);
  if (!yieldsElement(tpl)) return null;
  const params = arrow.params;
  if (!params[0] || params[0].type !== "Identifier") {
    throw new CompileError("the .map item parameter must be a simple name, e.g. items.map(item => \u2026)", locOf(arrow));
  }
  const list = {
    k: "list",
    src: validateExpr(callee.object),
    item: params[0].name,
    tpl
  };
  if (params[1]) {
    if (params[1].type !== "Identifier") throw new CompileError("the .map index parameter must be a simple name", locOf(arrow));
    list.index = params[1].name;
  }
  return list;
}
function cleanJsxText(value) {
  const lines = value.split("\n");
  let out = "";
  lines.forEach((rawLine, i) => {
    let line = rawLine;
    if (i !== 0) line = line.replace(/^[ \t\r]+/, "");
    if (i !== lines.length - 1) line = line.replace(/[ \t\r]+$/, "");
    if (line === "") return;
    out += (out === "" ? "" : " ") + line;
  });
  return out;
}
function attrValue(attr) {
  const value = attr.value ?? null;
  if (value === null) return { kind: "literal", value: true };
  if (value.type === "Literal") return { kind: "literal", value: value.value };
  if (value.type === "JSXExpressionContainer") {
    const expr = value.expression;
    if (expr.type === "JSXEmptyExpression") throw new CompileError("empty attribute expression", locOf(value));
    const lit = asLiteralJson(expr);
    return lit ? { kind: "literal", value: lit.value } : { kind: "expr", expr: validateExpr(expr) };
  }
  throw new CompileError("unsupported attribute value", locOf(value));
}
function asLiteralJson(node) {
  switch (node.type) {
    case "Literal":
      if (node.regex || typeof node.value === "bigint") return null;
      return { value: node.value };
    case "UnaryExpression": {
      const inner = asLiteralJson(node.argument);
      if (!inner || typeof inner.value !== "number") return null;
      if (node.operator === "-") return { value: -inner.value };
      if (node.operator === "+") return { value: +inner.value };
      return null;
    }
    case "ArrayExpression": {
      const out = [];
      for (const el of node.elements) {
        if (el === null || el.type === "SpreadElement") return null;
        const v = asLiteralJson(el);
        if (!v) return null;
        out.push(v.value);
      }
      return { value: out };
    }
    case "ObjectExpression": {
      const out = {};
      for (const p of node.properties) {
        if (p.type !== "Property" || p.computed || p.kind !== "init") return null;
        const key = keyName2(p.key);
        if (BLOCKED_KEYS.has(key)) throw new CompileError(`forbidden key: ${key}`, locOf(p.key));
        const v = asLiteralJson(p.value);
        if (!v) return null;
        out[key] = v.value;
      }
      return { value: out };
    }
    default:
      return null;
  }
}
function jsxName(name, at) {
  if (name.type !== "JSXIdentifier") throw new CompileError("namespaced/member element names are not supported", locOf(at));
  return name.name;
}
function jsxAttrName(attr) {
  const name = attr.name;
  if (name.type !== "JSXIdentifier") throw new CompileError("namespaced attributes are not supported", locOf(attr));
  return name.name;
}
function attrExpr(attr, name) {
  const value = attr.value ?? null;
  if (!value || value.type !== "JSXExpressionContainer") {
    throw new CompileError(`\`${name}\` must be an expression, e.g. ${name}={\u2026}`, locOf(attr));
  }
  return value.expression;
}
function keyName2(key) {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal") return String(key.value);
  throw new CompileError("unsupported key", locOf(key));
}
function elementChildren(children) {
  return children.filter((c) => {
    if (c.type === "JSXText") return c.value.trim() !== "";
    if (c.type === "JSXExpressionContainer") return c.expression.type !== "JSXEmptyExpression";
    return true;
  });
}

// src/features/applet/compile/index.ts
function compileApplet(source) {
  try {
    const program = parseSource(source);
    const tree = transform(extractRootElement(program));
    return { ok: true, tree };
  } catch (e) {
    if (e instanceof CompileError) return { ok: false, message: e.message, line: e.line, column: e.column };
    if (e instanceof RangeError) return { ok: false, message: "the applet is nested too deeply" };
    throw e;
  }
}
function validateApplet(source) {
  const r = compileApplet(source);
  if (!r.ok) return { ok: false, message: r.message, line: r.line, column: r.column };
  const smoke = smokeTestApplet(r.tree);
  return smoke.ok ? { ok: true } : { ok: false, message: smoke.message };
}
function extractRootElement(program) {
  const body = program.body.filter((s) => s.type !== "EmptyStatement");
  if (body.length !== 1 || body[0].type !== "ExpressionStatement") {
    throw new CompileError("an applet must be a single <Widget> \u2026 </Widget> expression");
  }
  return body[0].expression;
}
export {
  validateApplet
};
