/**
 * 方寸魔方 · 状态求解器（二阶 / 三阶）
 *
 * 只依赖 cube.js。从「当前魔方状态」出发，计算一套逐步还原的转动序列。
 * 不依赖转动历史：任意打乱状态都能算出一条从当前状态走到复原的路径。
 *
 * 思路：把「从当前状态到复原」拆成几个小阶段，每个阶段都是一个有限小状态图，
 * 用 BFS 从目标态反推，记录每一步该用哪个生成动作，再把动作展开成具体转层：
 *   1) 底层十字（三阶）：四颗 D 棱的状态空间 24^4
 *   2) 底层角块（二阶/三阶）：四颗 D 角的状态空间 24^4，动作是 U 与四向「右手公式」
 *   3) 中层棱块（三阶）：四颗中层棱 24^4，动作是 U 与四向插入公式
 *   4) 顶面朝向：2^4 × 3^4 = 1296 种（二阶只看角块 3^4 = 81）
 *   5) 顶层归位：角块排列 4! × 棱块排列 4!（二阶只看角块排列）
 * 表在首次求解时构建并缓存；最终结果会回放到引擎魔方上校验，校验不过则返回 ok:false。
 */
var C = require('./cube');

var FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
var FACE_OFFSET = {};
for (var fi = 0; fi < FACES.length; fi++) FACE_OFFSET[FACES[fi]] = fi * 9;

var SOLVED = [];
for (var si = 0; si < 54; si++) SOLVED[si] = FACES[Math.floor(si / 9)];

var FACE_NORMAL = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
var NORMAL_FACE = {};
(function () {
  for (var f in FACE_NORMAL) NORMAL_FACE[FACE_NORMAL[f].join(',')] = f;
})();

var CORNER_ORDER = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
var EDGE_ORDER = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
var CORNER_VEC = { URF: [1, 1, 1], UFL: [-1, 1, 1], ULB: [-1, 1, -1], UBR: [1, 1, -1], DFR: [1, -1, 1], DLF: [-1, -1, 1], DBL: [-1, -1, -1], DRB: [1, -1, -1] };
var EDGE_VEC = { UR: [1, 1, 0], UF: [0, 1, 1], UL: [-1, 1, 0], UB: [0, 1, -1], DR: [1, -1, 0], DF: [0, -1, 1], DL: [-1, -1, 0], DB: [0, -1, -1], FR: [1, 0, 1], FL: [-1, 0, 1], BL: [-1, 0, -1], BR: [1, 0, -1] };
var CORNER_IDX = {}, EDGE_IDX = {};
for (var ci = 0; ci < CORNER_ORDER.length; ci++) CORNER_IDX[CORNER_ORDER[ci]] = ci;
for (var ei = 0; ei < EDGE_ORDER.length; ei++) EDGE_IDX[EDGE_ORDER[ei]] = ei;

/* ============ 几何：面块分组与有序面块表 ============ */

function faceletWorld(i) {
  var face = FACES[Math.floor(i / 9)];
  var local = i % 9;
  var row = Math.floor(local / 3);
  var col = local % 3;
  var b = C.FACE_BASIS[face];
  var a = col - 1;
  var d = 1 - row;
  return [
    b.normal[0] + b.u[0] * a + b.v[0] * d,
    b.normal[1] + b.u[1] * a + b.v[1] * d,
    b.normal[2] + b.u[2] * a + b.v[2] * d
  ];
}

var CORNER_NAME_BY_VEC = {};
for (var cnv in CORNER_VEC) CORNER_NAME_BY_VEC[CORNER_VEC[cnv].join(',')] = cnv;
var EDGE_NAME_BY_VEC = {};
for (var env in EDGE_VEC) EDGE_NAME_BY_VEC[EDGE_VEC[env].join(',')] = env;

// 每个角/棱位置的面块下标列表（按几何顺序）；以及标准朝向用的有序表（U/D 或 F/B 面块在首位）
var CORNER_POS = {}, EDGE_POS = {}, CORNER_ORD = {}, EDGE_ORD = {};
(function () {
  var groupsC = {}, groupsE = {};
  for (var i = 0; i < 54; i++) {
    var w = faceletWorld(i).join(',');
    if (CORNER_NAME_BY_VEC[w]) (groupsC[CORNER_NAME_BY_VEC[w]] = groupsC[CORNER_NAME_BY_VEC[w]] || []).push(i);
    else if (EDGE_NAME_BY_VEC[w]) (groupsE[EDGE_NAME_BY_VEC[w]] = groupsE[EDGE_NAME_BY_VEC[w]] || []).push(i);
  }
  function faceOf(idx) { return FACES[Math.floor(idx / 9)]; }
  CORNER_ORDER.forEach(function (n) {
    var v = CORNER_VEC[n];
    var axes = [0, 1, 2].filter(function (ax) { return v[ax] !== 0; });
    // 与手性一致的三面轮换顺序：sx*sy*sz>0 取 (X,Y,Z)，否则 (X,Z,Y)
    var axisOrder = (v[0] * v[1] * v[2] > 0) ? [0, 1, 2] : [0, 2, 1];
    var want = axisOrder.map(function (ax) {
      if (ax === 0) return v[0] > 0 ? 'R' : 'L';
      if (ax === 1) return v[1] > 0 ? 'U' : 'D';
      return v[2] > 0 ? 'F' : 'B';
    });
    var g = groupsC[n];
    var geo = want.map(function (f) {
      for (var k = 0; k < g.length; k++) if (faceOf(g[k]) === f) return g[k];
      return -1;
    });
    CORNER_POS[n] = geo;
    // 标准朝向：U/D 面块排第一，其余保持几何循环序
    var pivot = 0;
    for (var k2 = 0; k2 < 3; k2++) if (faceOf(geo[k2]) === 'U' || faceOf(geo[k2]) === 'D') { pivot = k2; break; }
    CORNER_ORD[n] = [geo[pivot], geo[(pivot + 1) % 3], geo[(pivot + 2) % 3]];
  });
  EDGE_ORDER.forEach(function (n) {
    var v = EDGE_VEC[n];
    var axes = [0, 1, 2].filter(function (ax) { return v[ax] !== 0; });
    var prod = v[axes[0]] * v[axes[1]];
    var order = prod > 0 ? axes : [axes[1], axes[0]];
    var want = order.map(function (ax) {
      if (ax === 0) return v[0] > 0 ? 'R' : 'L';
      if (ax === 1) return v[1] > 0 ? 'U' : 'D';
      return v[2] > 0 ? 'F' : 'B';
    });
    var g = groupsE[n];
    var geo = want.map(function (f) {
      for (var k = 0; k < g.length; k++) if (faceOf(g[k]) === f) return g[k];
      return -1;
    });
    EDGE_POS[n] = geo;
    // 标准朝向：U/D 棱取 U/D 面块在前；中层棱取 F/B 面块在前
    var hasUD = geo.some(function (ix) { var f = faceOf(ix); return f === 'U' || f === 'D'; });
    var pref = hasUD ? ['U', 'D'] : ['F', 'B'];
    var pivot = 0;
    for (var k3 = 0; k3 < 2; k3++) if (pref.indexOf(faceOf(geo[k3])) >= 0) { pivot = k3; break; }
    EDGE_ORD[n] = [geo[pivot], geo[(pivot + 1) % 2]];
  });
})();
/* ============ 面块级转动表 ============ */

// FACE_PERM[face][turns][newIdx] = oldIdx，newFl[i] = oldFl[FACE_PERM[face][turns][i]]
var FACE_PERM = {};
(function () {
  FACES.forEach(function (f) {
    FACE_PERM[f] = {};
    [1, 2, 3].forEach(function (t) {
      var cube = C.createCube(3);
      var homeIdx = [];
      for (var a = 0; a < cube.cubies.length; a++) {
        var cb = cube.cubies[a];
        homeIdx[a] = cb.stickers.map(function (st) {
          return faceletIndex(cb.pos, C.matrixVec(cb.orient, st.normal));
        });
      }
      C.applyMove(cube, C.faceToMove(3, f, t));
      var perm = new Array(54);
      for (var b = 0; b < cube.cubies.length; b++) {
        var c2 = cube.cubies[b];
        for (var s = 0; s < c2.stickers.length; s++) {
          var ni = faceletIndex(c2.pos, C.matrixVec(c2.orient, c2.stickers[s].normal));
          perm[ni] = homeIdx[b][s];
        }
      }
      FACE_PERM[f][t] = perm;
    });
  });
})();

function faceletIndex(pos2, normal) {
  var w = [pos2[0] / 2, pos2[1] / 2, pos2[2] / 2];
  var face = NORMAL_FACE[[Math.round(normal[0]), Math.round(normal[1]), Math.round(normal[2])].join(',')];
  var b = C.FACE_BASIS[face];
  var a = w[0] * b.u[0] + w[1] * b.u[1] + w[2] * b.u[2];
  var c = w[0] * b.v[0] + w[1] * b.v[1] + w[2] * b.v[2];
  return FACE_OFFSET[face] + Math.round(1 - c) * 3 + Math.round(a + 1);
}

function applyFace(fl, face, turns) {
  turns = ((turns % 4) + 4) % 4;
  if (!turns) return fl;
  var perm = FACE_PERM[face][turns];
  var out = new Array(54);
  for (var i = 0; i < 54; i++) out[i] = fl[perm[i]];
  return out;
}

function tokenizeAlg(alg) {
  var out = [];
  var parts = String(alg || '').trim().split(/\s+/);
  for (var i = 0; i < parts.length; i++) {
    var tok = parts[i];
    if (!tok) continue;
    var f = tok.charAt(0).toUpperCase();
    var rest = tok.slice(1);
    var t = 1;
    if (rest === "'") t = 3;
    else if (rest === '2') t = 2;
    out.push([f, t]);
  }
  return out;
}

function applyTokens(fl, tokens) {
  for (var i = 0; i < tokens.length; i++) fl = applyFace(fl, tokens[i][0], tokens[i][1]);
  return fl;
}

/* ============ 颜色/块位置读取 ============ */

function cornerHomeByColors(a, b, c) {
  for (var i = 0; i < CORNER_ORDER.length; i++) {
    var n = CORNER_ORDER[i];
    var pos = CORNER_POS[n];
    var s0 = SOLVED[pos[0]], s1 = SOLVED[pos[1]], s2 = SOLVED[pos[2]];
    if ((a === s0 && b === s1 && c === s2) || (a === s1 && b === s2 && c === s0) || (a === s2 && b === s0 && c === s1) ||
        (a === s0 && b === s2 && c === s1) || (a === s1 && b === s0 && c === s2) || (a === s2 && b === s1 && c === s0)) return i;
  }
  return -1;
}
function edgeHomeByColors(a, b) {
  for (var i = 0; i < EDGE_ORDER.length; i++) {
    var n = EDGE_ORDER[i];
    var pos = EDGE_POS[n];
    var s0 = SOLVED[pos[0]], s1 = SOLVED[pos[1]];
    if ((a === s0 && b === s1) || (a === s1 && b === s0)) return i;
  }
  return -1;
}

// 读取当前面块：每块返回位置下标与标准朝向
function readCorners(fl) {
  var out = [];
  for (var p = 0; p < 8; p++) {
    var pos = CORNER_POS[CORNER_ORDER[p]];
    var home = cornerHomeByColors(fl[pos[0]], fl[pos[1]], fl[pos[2]]);
    out[p] = { home: home, pos: p, ori: -1 };
  }
  // 按 home 归位：home -> {pos, ori}
  var res = new Array(8);
  for (var p2 = 0; p2 < 8; p2++) {
    var pos2 = CORNER_POS[CORNER_ORDER[p2]];
    var c0 = fl[pos2[0]], c1 = fl[pos2[1]], c2 = fl[pos2[2]];
    var home2 = cornerHomeByColors(c0, c1, c2);
    // 标准朝向：该块 U/D 色在位置有序面块中的下标
    var prefColor = SOLVED[CORNER_ORD[CORNER_ORDER[home2]][0]];
    var ord = CORNER_ORD[CORNER_ORDER[p2]];
    var ori = 0;
    for (var k = 0; k < 3; k++) if (fl[ord[k]] === prefColor) { ori = k; break; }
    res[home2] = { pos: p2, ori: ori };
  }
  return res; // res[homeIndex] = {pos, ori}
}

function readEdges(fl) {
  var res = new Array(12);
  for (var p = 0; p < 12; p++) {
    var pos = EDGE_POS[EDGE_ORDER[p]];
    var e0 = fl[pos[0]], e1 = fl[pos[1]];
    var home = edgeHomeByColors(e0, e1);
    var prefColor = SOLVED[EDGE_ORD[EDGE_ORDER[home]][0]];
    var ord = EDGE_ORD[EDGE_ORDER[p]];
    var ori = (fl[ord[0]] === prefColor) ? 0 : 1;
    res[home] = { pos: p, ori: ori };
  }
  return res; // res[homeIndex] = {pos, ori}
}

/* ============ 单块状态转移表 ============ */

// 块状态编码： (位置下标 * 朝向数 + 朝向)，角块 8*3=24 种，棱块 12*2=24 种
var C_MOVE = {}, E_MOVE = {};
(function () {
  FACES.forEach(function (f) {
    C_MOVE[f] = {}; E_MOVE[f] = {};
    [1, 2, 3].forEach(function (t) {
      var after = applyFace(SOLVED.slice(), f, t);
      var dc = (function () {
        // 每块从 home 到 dest 的朝向
        var destPos = new Array(24), deltaAtDest = new Array(24);
        for (var p = 0; p < 8; p++) {
          var pos = CORNER_POS[CORNER_ORDER[p]];
          var home = cornerHomeByColors(after[pos[0]], after[pos[1]], after[pos[2]]);
          var prefColor = SOLVED[CORNER_ORD[CORNER_ORDER[home]][0]];
          var ord = CORNER_ORD[CORNER_ORDER[p]];
          var ori = 0;
          for (var k = 0; k < 3; k++) if (after[ord[k]] === prefColor) { ori = k; break; }
          destPos[home] = p; deltaAtDest[p] = ori;
        }
        return { destPos: destPos, deltaAtDest: deltaAtDest };
      })();
      var tc = new Array(24);
      for (var ps = 0; ps < 24; ps++) {
        var pos0 = Math.floor(ps / 3), ori0 = ps % 3;
        var dp = dc.destPos[pos0];
        tc[ps] = dp * 3 + (ori0 + dc.deltaAtDest[dp]) % 3;
      }
      C_MOVE[f][t] = tc;
      var de = (function () {
        var destPos = new Array(12), deltaAtDest = new Array(12);
        for (var p2 = 0; p2 < 12; p2++) {
          var pos = EDGE_POS[EDGE_ORDER[p2]];
          var home = edgeHomeByColors(after[pos[0]], after[pos[1]]);
          var prefColor = SOLVED[EDGE_ORD[EDGE_ORDER[home]][0]];
          var ord = EDGE_ORD[EDGE_ORDER[p2]];
          var ori = (after[ord[0]] === prefColor) ? 0 : 1;
          destPos[home] = p2; deltaAtDest[p2] = ori;
        }
        return { destPos: destPos, deltaAtDest: deltaAtDest };
      })();
      var te = new Array(24);
      for (var q = 0; q < 24; q++) {
        var posq = Math.floor(q / 2), oriq = q % 2;
        var dq = de.destPos[posq];
        te[q] = dq * 2 + (oriq + de.deltaAtDest[dq]) % 2;
      }
      E_MOVE[f][t] = te;
    });
  });
})();

// 把一串面转动合成为单块状态转移表
function composeMoves(kind, tokens) {
  var table = new Array(24);
  for (var i = 0; i < 24; i++) table[i] = i;
  for (var k = 0; k < tokens.length; k++) {
    var m = (kind === 'corner' ? C_MOVE : E_MOVE)[tokens[k][0]][tokens[k][1]];
    var next = new Array(24);
    for (var s = 0; s < 24; s++) next[s] = m[table[s]];
    table = next;
  }
  return table;
}

function invertTokens(tokens) {
  var out = [];
  for (var i = tokens.length - 1; i >= 0; i--) {
    var t = tokens[i][1];
    out.push([tokens[i][0], (4 - t) % 4]);
  }
  return out;
}

// 整视角映射：把在视角 k 下的面字母换成真实面字母（绕 y 轴旋转 (x,y,z)->(z,y,-x)，即 F->R->B->L）
function rotVecY(v, n) { for (var i = 0; i < n; i++) v = [v[2], v[1], -v[0]]; return v; }
function realFace(k, viewFace) {
  var v = rotVecY(FACE_NORMAL[viewFace].slice(), (4 - (k % 4)) % 4);
  return NORMAL_FACE[v.join(',')];
}

function mappedTokens(k, alg) {
  var toks = tokenizeAlg(alg);
  var out = [];
  for (var i = 0; i < toks.length; i++) out.push([realFace(k, toks[i][0]), toks[i][1]]);
  return out;
}

/* ============ 通用：按「块状态空间 24^4」建 BFS 表 ============ */

var NUM4 = 24 * 24 * 24 * 24; // 331776

function buildPieceStage(kind, pieceNames, gens) {
  // gens: [{ fwd: Int8Array(24), inv: Int8Array(24), tokens: [[face,turns]...] }]
  var goalStates = [];
  var base = kind === 'corner' ? 3 : 2;
  for (var i = 0; i < 4; i++) goalStates.push((kind === 'corner' ? CORNER_IDX[pieceNames[i]] : EDGE_IDX[pieceNames[i]]) * base);
  var goal = goalStates[0] + goalStates[1] * 24 + goalStates[2] * 576 + goalStates[3] * 13824;
  var firstGen = new Uint8Array(NUM4);
  firstGen.fill(255);
  firstGen[goal] = 254;
  var queue = new Uint32Array(NUM4);
  var head = 0, tail = 0;
  queue[tail++] = goal;
  var genCount = gens.length;
  while (head < tail) {
    var code = queue[head++];
    var s0 = code % 24;
    var s1 = Math.floor(code / 24) % 24;
    var s2 = Math.floor(code / 576) % 24;
    var s3 = Math.floor(code / 13824) % 24;
    for (var g = 0; g < genCount; g++) {
      var inv = gens[g].inv;
      var nc = inv[s0] + inv[s1] * 24 + inv[s2] * 576 + inv[s3] * 13824;
      if (firstGen[nc] === 255) {
        firstGen[nc] = g;
        queue[tail++] = nc;
      }
    }
  }
  return {
    goal: goal,
    firstGen: firstGen,
    gens: gens,
    readCode: function (fl) {
      var dec = kind === 'corner' ? readCorners(fl) : readEdges(fl);
      var code = 0, mul = 1;
      for (var i2 = 0; i2 < 4; i2++) {
        var home = kind === 'corner' ? CORNER_IDX[pieceNames[i2]] : EDGE_IDX[pieceNames[i2]];
        var st = dec[home];
        var sc = st.pos * base + st.ori;
        code += sc * mul;
        mul *= 24;
      }
      return code;
    },
    step: function (code, g) {
      var fwd = gens[g].fwd;
      return fwd[code % 24] + fwd[Math.floor(code / 24) % 24] * 24 + fwd[Math.floor(code / 576) % 24] * 576 + fwd[Math.floor(code / 13824) % 24] * 13824;
    }
  };
}

/* ============ 顶层阶段（朝向 / 排列） ============ */

var U_EDGES = ['UR', 'UF', 'UL', 'UB'];
var U_CORNERS = ['URF', 'UFL', 'ULB', 'UBR'];

// 由 gen 的 tokens 推出它在 U 层 8 块上的作用：每个 U 槽位的块去哪个槽位 + 到位后的朝向增量
function uLayerGenEffect(tokens) {
  var after = applyTokens(SOLVED.slice(), tokens);
  // 棱：UR/UF/UL/UB 槽位
  var mE = new Array(4), dE = new Array(4);
  for (var s = 0; s < 4; s++) {
    var homePosIdx = EDGE_IDX[U_EDGES[s]];
    var posP = -1;
    for (var p = 0; p < 4; p++) {
      // 该 U 槽位当前放的是不是 home 块 s
      var nowHome = edgeHomeByColors(after[EDGE_POS[U_EDGES[p]][0]], after[EDGE_POS[U_EDGES[p]][1]]);
      if (nowHome === homePosIdx) { posP = p; break; }
    }
    if (posP < 0) return null;
    var prefColor = SOLVED[EDGE_ORD[U_EDGES[s]][0]];
    var ori = (after[EDGE_ORD[U_EDGES[posP]][0]] === prefColor) ? 0 : 1;
    mE[s] = posP; dE[posP] = ori;
  }
  var mC = new Array(4), dC = new Array(4);
  for (var s2 = 0; s2 < 4; s2++) {
    var homePosIdx2 = CORNER_IDX[U_CORNERS[s2]];
    var posP2 = -1;
    for (var q = 0; q < 4; q++) {
      var cp = CORNER_POS[U_CORNERS[q]];
      var nowHome2 = cornerHomeByColors(after[cp[0]], after[cp[1]], after[cp[2]]);
      if (nowHome2 === homePosIdx2) { posP2 = q; break; }
    }
    if (posP2 < 0) return null;
    var prefColor2 = SOLVED[CORNER_ORD[U_CORNERS[s2]][0]];
    var ori2 = 0;
    for (var k = 0; k < 3; k++) if (after[CORNER_ORD[U_CORNERS[posP2]][k]] === prefColor2) { ori2 = k; break; }
    mC[s2] = posP2; dC[posP2] = ori2;
  }
  return { mE: mE, dE: dE, mC: mC, dC: dC };
}

function buildOllStage(withEdges) {
  // 状态：棱朝向掩码（4 bit，可选） × 角朝向（4 位三进制，0..80）
  var numStates = withEdges ? 16 * 81 : 81;
  var genDefs = [];
  var gens = [];
  function addGen(k, alg) {
    var tokens = alg ? mappedTokens(k, alg) : [['U', k]];
    var eff = uLayerGenEffect(tokens);
    if (!eff) return;
    genDefs.push({ tokens: tokens, label: alg ? alg + '@' + k : (k === 1 ? 'U' : k === 2 ? 'U2' : 'U\''), eff: eff });
  }
  for (var k = 1; k <= 3; k++) addGen(k, null);
  for (var k2 = 0; k2 < 4; k2++) addGen(k2, "R U R' U R U2 R'");
  if (withEdges) {
    for (var k3 = 0; k3 < 4; k3++) addGen(k3, "F R U R' U' F'");
  }
  // 状态编码：state = 棱朝向位掩码 e + 16 * 角朝向三进制码 c（无棱时 state = c）
  function encode2(c, e) { return withEdges ? e + c * 16 : c; }
  var numStates2 = withEdges ? 16 * 81 : 81;
  function decode2(state) {
    if (!withEdges) return { c: state, e: 0 };
    return { c: Math.floor(state / 16), e: state % 16 };
  }
  function makeTransClean(eff, inverse) {
    return function (state) {
      var st = decode2(state);
      var oldE = [0, 0, 0, 0], newE = [0, 0, 0, 0];
      for (var i = 0; i < 4; i++) oldE[i] = (st.e >> i) & 1;
      for (var s = 0; s < 4; s++) {
        var dest = eff.mE[s];
        if (!inverse) newE[dest] = (oldE[s] + eff.dE[dest]) % 2;
        else newE[s] = ((oldE[dest] - eff.dE[dest]) % 2 + 2) % 2;
      }
      var eOut = newE[0] | (newE[1] << 1) | (newE[2] << 2) | (newE[3] << 3);
      var oldC = [0, 0, 0, 0], newC = [0, 0, 0, 0];
      var tmp = st.c;
      for (var j = 0; j < 4; j++) { oldC[j] = tmp % 3; tmp = Math.floor(tmp / 3); }
      for (var s2 = 0; s2 < 4; s2++) {
        var dest2 = eff.mC[s2];
        if (!inverse) newC[dest2] = (oldC[s2] + eff.dC[dest2]) % 3;
        else newC[s2] = ((oldC[dest2] - eff.dC[dest2]) % 3 + 3) % 3;
      }
      var cOut = newC[0] + newC[1] * 3 + newC[2] * 9 + newC[3] * 27;
      return encode2(cOut, eOut);
    };
  }
  gens = genDefs.map(function (gd) {
    return { tokens: gd.tokens, label: gd.label, fwd: makeTransClean(gd.eff, false), inv: makeTransClean(gd.eff, true) };
  });
  var firstGen = new Uint8Array(numStates2);
  firstGen.fill(255);
  firstGen[0] = 254;
  var queue = new Uint16Array(numStates2);
  var head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    var st = queue[head++];
    for (var g = 0; g < gens.length; g++) {
      var pre = gens[g].inv(st);
      if (firstGen[pre] === 255) { firstGen[pre] = g; queue[tail++] = pre; }
    }
  }
  return {
    goal: 0,
    firstGen: firstGen,
    gens: gens,
    numStates: numStates2,
    readCode: function (fl) {
      var ebits = 0;
      if (withEdges) {
        for (var i = 0; i < 4; i++) {
          var ord = EDGE_ORD[U_EDGES[i]];
          var ori = (fl[ord[0]] === 'U') ? 0 : 1;
          ebits |= ori << i;
        }
      }
      var ccode = 0, mul = 1;
      for (var j = 0; j < 4; j++) {
        var ord2 = CORNER_ORD[U_CORNERS[j]];
        var ori2 = 0;
        for (var k = 0; k < 3; k++) if (fl[ord2[k]] === 'U') { ori2 = k; break; }
        ccode += ori2 * mul;
        mul *= 3;
      }
      return encode2(ccode, ebits);
    },
    step: function (code, g) { return gens[g].fwd(code); }
  };
}

// 顶层排列阶段：角/棱排列（slot -> home 的 4 位排列），可选只角块
function buildPllStage(withEdges) {
  var A_PERM = "R' F R' B2 R F' R' B2 R2";
  var U_A = "R U' R U R U R U' R' U' R2";
  var U_B = "R2 U R U R' U' R' U' R' U R'";
  var genDefs = [];
  function permFromSim(tokens, homes, posOf) {
    // 返回 m[slot] = 槽位 slot 上的块移动后的槽位
    var after = applyTokens(SOLVED.slice(), tokens);
    var m = {};
    for (var s = 0; s < 4; s++) {
      var homeIdx = homes[s];
      var destSlot = -1;
      for (var p = 0; p < 4; p++) {
        var h = posOf.call(null, after, p);
        if (h === homeIdx) { destSlot = p; break; }
      }
      m[s] = destSlot;
    }
    return m;
  }
  function cornerAtSlot(after, p) {
    var cp = CORNER_POS[U_CORNERS[p]];
    return cornerHomeByColors(after[cp[0]], after[cp[1]], after[cp[2]]);
  }
  function edgeAtSlot(after, p) {
    var ep = EDGE_POS[U_EDGES[p]];
    return edgeHomeByColors(after[ep[0]], after[ep[1]]);
  }
  var uCornerHomes = U_CORNERS.map(function (n) { return CORNER_IDX[n]; });
  var uEdgeHomes = U_EDGES.map(function (n) { return EDGE_IDX[n]; });
  function addGen(tokens, label) {
    var mC = permFromSim(tokens, uCornerHomes, cornerAtSlot);
    var mE = withEdges ? permFromSim(tokens, uEdgeHomes, edgeAtSlot) : null;
    for (var i = 0; i < 4; i++) {
      if (mC[i] < 0) return;
      if (withEdges && mE[i] < 0) return;
    }
    genDefs.push({ tokens: tokens, label: label, mC: [mC[0], mC[1], mC[2], mC[3]], mE: mE ? [mE[0], mE[1], mE[2], mE[3]] : null });
  }
  for (var k = 1; k <= 3; k++) addGen([['U', k]], k === 1 ? 'U' : k === 2 ? 'U2' : "U'");
  for (var k2 = 0; k2 < 4; k2++) addGen(mappedTokens(k2, A_PERM), 'A@' + k2);
  if (withEdges) {
    for (var k3 = 0; k3 < 4; k3++) addGen(mappedTokens(k3, U_A), 'Ua@' + k3);
    for (var k4 = 0; k4 < 4; k4++) addGen(mappedTokens(k4, U_B), 'Ub@' + k4);
  }
  function arrToCode(arr) { return arr[0] + arr[1] * 4 + arr[2] * 16 + arr[3] * 64; }
  function codeToArr(code) {
    return [code % 4, Math.floor(code / 4) % 4, Math.floor(code / 16) % 4, Math.floor(code / 64) % 4];
  }
  function permuteCode(code, m, inverse) {
    var arr = codeToArr(code);
    var out = [0, 0, 0, 0];
    for (var s = 0; s < 4; s++) {
      if (!inverse) out[m[s]] = arr[s];
      else out[s] = arr[m[s]];
    }
    return arrToCode(out);
  }
  var NUM_P = 256;
  var numStates = withEdges ? NUM_P * NUM_P : NUM_P;
  var GOAL_CORNER = arrToCode([0, 1, 2, 3]);
  var GOAL = withEdges ? GOAL_CORNER * NUM_P + GOAL_CORNER : GOAL_CORNER;
  function decodeState(state) {
    if (!withEdges) return { c: state, e: 0 };
    return { c: Math.floor(state / NUM_P), e: state % NUM_P };
  }
  function encodeState(c, e) { return withEdges ? c * NUM_P + e : c; }
  var gens = genDefs.map(function (gd) {
    return {
      tokens: gd.tokens, label: gd.label,
      fwd: function (state) {
        var st = decodeState(state);
        var e = withEdges ? permuteCode(st.e, gd.mE, false) : 0;
        return encodeState(permuteCode(st.c, gd.mC, false), e);
      },
      inv: function (state) {
        var st = decodeState(state);
        var e = withEdges ? permuteCode(st.e, gd.mE, true) : 0;
        return encodeState(permuteCode(st.c, gd.mC, true), e);
      }
    };
  });
  var firstGen = new Uint8Array(numStates);
  firstGen.fill(255);
  firstGen[GOAL] = 254;
  var queue = new Uint32Array(numStates);
  var head = 0, tail = 0;
  queue[tail++] = GOAL;
  while (head < tail) {
    var st = queue[head++];
    for (var g = 0; g < gens.length; g++) {
      var pre = gens[g].inv(st);
      if (firstGen[pre] === 255) { firstGen[pre] = g; queue[tail++] = pre; }
    }
  }
  return {
    goal: GOAL,
    firstGen: firstGen,
    gens: gens,
    numStates: numStates,
    readCode: function (fl) {
      var cArr = [0, 0, 0, 0], eArr = [0, 0, 0, 0];
      for (var p = 0; p < 4; p++) {
        var cp = CORNER_POS[U_CORNERS[p]];
        var home = cornerHomeByColors(fl[cp[0]], fl[cp[1]], fl[cp[2]]);
        cArr[p] = U_CORNERS.indexOf(CORNER_ORDER[home]);
        if (withEdges) {
          var ep = EDGE_POS[U_EDGES[p]];
          var homeE = edgeHomeByColors(fl[ep[0]], fl[ep[1]]);
          eArr[p] = U_EDGES.indexOf(EDGE_ORDER[homeE]);
        }
      }
      return encodeState(arrToCode(cArr), withEdges ? arrToCode(eArr) : 0);
    },
    step: function (code, g) { return gens[g].fwd(code); }
  };
}

var IS_CORNER_FACELET = {};
for (var cfn in CORNER_POS) {
  for (var cfi = 0; cfi < CORNER_POS[cfn].length; cfi++) IS_CORNER_FACELET[CORNER_POS[cfn][cfi]] = true;
}

/* ============ 表缓存 ============ */

function genFromTokens(tokens, kind) {
  var fwd = composeMoves(kind, tokens);
  var inv = composeMoves(kind, invertTokens(tokens));
  return { tokens: tokens, fwd: fwd, inv: inv };
}

var TABLE_CACHE = {};

function getStage(name) {
  if (TABLE_CACHE[name]) return TABLE_CACHE[name];
  var table = null;
  if (name === 'cross') {
    var gens = [];
    FACES.forEach(function (f) {
      [1, 2, 3].forEach(function (t) {
        gens.push(genFromTokens([[f, t]], 'edge'));
      });
    });
    table = buildPieceStage('edge', ['DF', 'DR', 'DB', 'DL'], gens);
  } else if (name === 'firstCorners') {
    var gens2 = [];
    [1, 2, 3].forEach(function (t) { gens2.push(genFromTokens([['U', t]], 'corner')); });
    for (var k = 0; k < 4; k++) gens2.push(genFromTokens(mappedTokens(k, "R U R' U'"), 'corner'));
    table = buildPieceStage('corner', ['DFR', 'DLF', 'DBL', 'DRB'], gens2);
  } else if (name === 'middleEdges') {
    var gens3 = [];
    [1, 2, 3].forEach(function (t) { gens3.push(genFromTokens([['U', t]], 'edge')); });
    for (var k2 = 0; k2 < 4; k2++) gens3.push(genFromTokens(mappedTokens(k2, "U R U' R' U' F' U F"), 'edge'));
    table = buildPieceStage('edge', ['FR', 'FL', 'BL', 'BR'], gens3);
  } else if (name === 'oll3') {
    table = buildOllStage(true);
  } else if (name === 'oll2') {
    table = buildOllStage(false);
  } else if (name === 'pll3') {
    table = buildPllStage(true);
  } else if (name === 'pll2') {
    table = buildPllStage(false);
  }
  TABLE_CACHE[name] = table;
  return table;
}

/* ============ 求解主流程 ============ */

function readFaceletsFromCube(cube, size) {
  var out = new Array(54);
  var maxCoord = size - 1;
  for (var i = 0; i < cube.cubies.length; i++) {
    var cb = cube.cubies[i];
    var w = [cb.pos[0] / maxCoord, cb.pos[1] / maxCoord, cb.pos[2] / maxCoord];
    for (var s = 0; s < cb.stickers.length; s++) {
      var st = cb.stickers[s];
      var n = C.matrixVec(cb.orient, st.normal);
      var face = NORMAL_FACE[[Math.round(n[0]), Math.round(n[1]), Math.round(n[2])].join(',')];
      var b = C.FACE_BASIS[face];
      var a = w[0] * b.u[0] + w[1] * b.u[1] + w[2] * b.u[2];
      var c = w[0] * b.v[0] + w[1] * b.v[1] + w[2] * b.v[2];
      out[FACE_OFFSET[face] + Math.round(1 - c) * 3 + Math.round(a + 1)] = st.colorKey;
    }
  }
  return out;
}

function solveFacelets(cube, initial, size) {
  size = size || 3;
  var fl = initial.slice();
  var moves = []; // { face, turns } 真实面
  var failed = '';

  function playGen(table, g) {
    var toks = table.gens[g].tokens;
    for (var i = 0; i < toks.length; i++) {
      fl = applyFace(fl, toks[i][0], toks[i][1]);
      moves.push({ face: toks[i][0], turns: toks[i][1] });
    }
  }
  function runStage(name) {
    if (failed) return;
    var table = getStage(name);
    var code = table.readCode(fl);
    var guard = 0;
    while (code !== table.goal && guard++ < 60) {
      var g = table.firstGen[code];
      if (g === 255 || g === 254) { failed = name + '-unreachable'; return; }
      playGen(table, g);
      code = table.step(code, g);
    }
    if (code !== table.goal) failed = name + '-guard';
  }

  if (size === 3) runStage('cross');
  runStage('firstCorners');
  if (size === 3) runStage('middleEdges');
  runStage(size === 3 ? 'oll3' : 'oll2');
  runStage(size === 3 ? 'pll3' : 'pll2');

  if (!failed) {
    for (var ck = 0; ck < 54; ck++) {
      if (size === 2 && !IS_CORNER_FACELET[ck]) continue;
      if (fl[ck] !== SOLVED[ck]) { failed = 'final-facelets'; break; }
    }
  }

  // 回放校验：把 moves 应用到引擎魔方克隆上
  var verify = false;
  if (!failed) {
    var test = cloneCubeState(cube, size);
    for (var m = 0; m < moves.length; m++) {
      C.applyMove(test, C.faceToMove(size, moves[m].face, moves[m].turns));
    }
    verify = C.isSolved(test);
    if (!verify) failed = 'verify';
  }
  return { ok: !failed && verify, failed: failed, faceMoves: moves };
}

function cloneCubeState(cube, size) {
  var test = C.createCube(size);
  for (var i = 0; i < test.cubies.length; i++) {
    test.cubies[i].pos = cube.cubies[i].pos.slice();
    test.cubies[i].orient = cube.cubies[i].orient.slice();
  }
  return test;
}

function solve(cube, size) {
  size = size || 3;
  if (size !== 2 && size !== 3) return { ok: false, failed: 'unsupported', moves: [] };
  var fl = readFaceletsFromCube(cube, size);
  var res = solveFacelets(cube, fl, size);
  var moves = [];
  var rawMoves = [];
  var ok = res.ok;
  if (ok) {
    for (var i = 0; i < res.faceMoves.length; i++) {
      var mv = C.faceToMove(size, res.faceMoves[i].face, res.faceMoves[i].turns);
      rawMoves.push(C.cloneMove(mv));
    }
    // 合并相邻同层转动（如 U 后接 U2 → U'），缩短总步数
    moves = C.simplifyMoves(rawMoves);
    // 合并后再回放校验一次
    var check = cloneCubeState(cube, size);
    for (var k = 0; k < moves.length; k++) C.applyMove(check, moves[k]);
    if (!C.isSolved(check)) { ok = false; moves = rawMoves; }
  }
  return { ok: ok, failed: ok ? '' : (res.failed || 'verify-simplified'), moves: ok ? moves : [], rawCount: res.faceMoves.length };
}

module.exports = {
  solve: solve,
  readFaceletsFromCube: readFaceletsFromCube,
  _internal: { getStage: getStage, applyFace: applyFace, applyTokens: applyTokens, tokenizeAlg: tokenizeAlg, mappedTokens: mappedTokens, SOLVED: SOLVED, readCorners: readCorners, readEdges: readEdges, solveFacelets: solveFacelets, cloneCubeState: cloneCubeState }
};
