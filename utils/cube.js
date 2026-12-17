/**
 * 方寸魔方 · 魔方状态核心
 * 纯 JavaScript，不依赖 wx / DOM，可直接在 Node 中验证。
 *
 * 坐标系：x 向右，y 向上，z 朝向观察者（正面）。
 * 坐标使用「两倍坐标」整数：例如三阶为 -2, 0, 2，四阶为 -3, -1, 1, 3。
 * move = { axis: 'x' | 'y' | 'z', coord: 整数（该层在对应轴上的两倍坐标）, amount: 1 | -1 | 2 | -2 }
 * amount 为绕坐标轴正方向（右手定则）的四分之一圈数。
 */

var FACE_COLORS = {
  U: '#F8F4E8',
  D: '#FFD23F',
  R: '#F0443E',
  L: '#FF8A2B',
  F: '#1FB56B',
  B: '#2F7BFF'
};

var FACE_NAMES = {
  U: '顶层',
  D: '底层',
  R: '右层',
  L: '左层',
  F: '前层',
  B: '后层'
};

var HALF_BODY = 0.472;
var STICKER_HALF = 0.392;
var STICKER_RADIUS = 0.095;
var STICKER_OFFSET = 0.478;

var AXIS_INDEX = { x: 0, y: 1, z: 2 };

// 六个面的局部坐标基：normal、u、v。贴纸局部平面坐标 (a, b) -> f + u * a + v * b。
var FACE_BASIS = {
  U: { key: 'U', normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  D: { key: 'D', normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  R: { key: 'R', normal: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  L: { key: 'L', normal: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  F: { key: 'F', normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  B: { key: 'B', normal: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] }
};

var FACE_ORDER = ['U', 'D', 'R', 'L', 'F', 'B'];

var IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function buildStickerShape() {
  var points = [];
  var half = STICKER_HALF;
  var r = STICKER_RADIUS;
  var centers = [
    [half - r, half - r, 0, 90],
    [-(half - r), half - r, 90, 180],
    [-(half - r), -(half - r), 180, 270],
    [half - r, -(half - r), 270, 360]
  ];
  var steps = 6;
  for (var c = 0; c < centers.length; c++) {
    var cx = centers[c][0];
    var cy = centers[c][1];
    var start = centers[c][2];
    var end = centers[c][3];
    for (var s = 0; s <= steps; s++) {
      var rad = (start + ((end - start) * s) / steps) * Math.PI / 180;
      points.push([cx + Math.cos(rad) * r, cy + Math.sin(rad) * r]);
    }
  }
  return points;
}

var STICKER_SHAPE = buildStickerShape();

function normalizeAmount(n) {
  var v = ((n % 4) + 4) % 4;
  if (v === 3) return -1;
  if (v === 0) return 0;
  return v;
}

function createCube(size) {
  var n = size || 3;
  var maxCoord = n - 1;
  var cubies = [];
  var id = 0;
  for (var i = 0; i < n; i++) {
    for (var j = 0; j < n; j++) {
      for (var k = 0; k < n; k++) {
        var onSurface = i === 0 || i === n - 1 || j === 0 || j === n - 1 || k === 0 || k === n - 1;
        if (!onSurface) continue;
        var x2 = i * 2 - maxCoord;
        var y2 = j * 2 - maxCoord;
        var z2 = k * 2 - maxCoord;
        var pos = [x2, y2, z2];
        var stickers = [];
        for (var f = 0; f < FACE_ORDER.length; f++) {
          var basis = FACE_BASIS[FACE_ORDER[f]];
          var axis = AXIS_INDEX[basis.normal[0] !== 0 ? 'x' : basis.normal[1] !== 0 ? 'y' : 'z'];
          var sign = basis.normal[axis];
          if (pos[axis] === sign * maxCoord) {
            stickers.push({
              face: basis.key,
              colorKey: basis.key,
              normal: basis.normal,
              u: basis.u,
              v: basis.v
            });
          }
        }
        cubies.push({
          id: id++,
          home: [x2, y2, z2],
          pos: [x2, y2, z2],
          orient: IDENTITY.slice(),
          stickers: stickers
        });
      }
    }
  }
  return {
    size: n,
    cubies: cubies,
    maxCoord: maxCoord
  };
}

function getLayerCubies(cube, axis, coord) {
  var idx = AXIS_INDEX[axis];
  var list = [];
  for (var i = 0; i < cube.cubies.length; i++) {
    if (cube.cubies[i].pos[idx] === coord) list.push(cube.cubies[i]);
  }
  return list;
}

/**
 * 精确的 90° 旋转矩阵（amount 可为 ±1、±2、任意整数）。
 */
function exactRotation(axis, amount) {
  var a = normalizeAmount(amount);
  if (axis === 'x') {
    if (a === 1) return [1, 0, 0, 0, 0, -1, 0, 1, 0];
    if (a === -1) return [1, 0, 0, 0, 0, 1, 0, -1, 0];
    if (a === 2) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
  } else if (axis === 'y') {
    if (a === 1) return [0, 0, 1, 0, 1, 0, -1, 0, 0];
    if (a === -1) return [0, 0, -1, 0, 1, 0, 1, 0, 0];
    if (a === 2) return [-1, 0, 0, 0, 1, 0, 0, 0, -1];
  } else {
    if (a === 1) return [0, -1, 0, 1, 0, 0, 0, 0, 1];
    if (a === -1) return [0, 1, 0, -1, 0, 0, 0, 0, 1];
    if (a === 2) return [-1, 0, 0, 0, -1, 0, 0, 0, 1];
  }
  return IDENTITY.slice();
}

/** 任意角度旋转矩阵（右手定则），用于动画与渲染。 */
function rotationMatrix(axis, angle) {
  var c = Math.cos(angle);
  var s = Math.sin(angle);
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

function matrixVec(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
  ];
}

function matrixMul(a, b) {
  var out = new Array(9);
  for (var r = 0; r < 3; r++) {
    for (var c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[r * 3] * b[c] +
        a[r * 3 + 1] * b[3 + c] +
        a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

function applyMove(cube, move) {
  var idx = AXIS_INDEX[move.axis];
  var amount = normalizeAmount(move.amount);
  if (!amount) return cube;
  var rot = exactRotation(move.axis, amount);
  for (var i = 0; i < cube.cubies.length; i++) {
    var cubie = cube.cubies[i];
    if (cubie.pos[idx] !== move.coord) continue;
    var np = matrixVec(rot, cubie.pos);
    cubie.pos = [Math.round(np[0]), Math.round(np[1]), Math.round(np[2])];
    var no = matrixMul(rot, cubie.orient);
    for (var k = 0; k < 9; k++) no[k] = Math.round(no[k]);
    cubie.orient = no;
  }
  return cube;
}

function isSolved(cube) {
  for (var i = 0; i < cube.cubies.length; i++) {
    var c = cube.cubies[i];
    for (var k = 0; k < 3; k++) {
      if (c.pos[k] !== c.home[k]) return false;
    }
    // 只看可见贴纸朝向：单色中心块绕自身法线旋转不可见，不算未复原
    for (var s = 0; s < c.stickers.length; s++) {
      var n = matrixVec(c.orient, c.stickers[s].normal);
      var hn = c.stickers[s].normal;
      if (n[0] !== hn[0] || n[1] !== hn[1] || n[2] !== hn[2]) return false;
    }
  }
  return true;
}

/** 面转 -> 通用 move。turns：1 为顺时针 90°，2 为 180°，3 为逆时针 90°。 */
function faceToMove(size, face, turns) {
  var maxCoord = size - 1;
  var t = typeof turns === 'number' ? turns : 1;
  if (face === 'U') return { axis: 'y', coord: maxCoord, amount: normalizeAmount(-t) };
  if (face === 'D') return { axis: 'y', coord: -maxCoord, amount: normalizeAmount(t) };
  if (face === 'R') return { axis: 'x', coord: maxCoord, amount: normalizeAmount(-t) };
  if (face === 'L') return { axis: 'x', coord: -maxCoord, amount: normalizeAmount(t) };
  if (face === 'F') return { axis: 'z', coord: maxCoord, amount: normalizeAmount(-t) };
  if (face === 'B') return { axis: 'z', coord: -maxCoord, amount: normalizeAmount(t) };
  return null;
}

/** 解析 "R U R' U2" 这类只含外层转动的公式。 */
function parseMoves(size, text) {
  var tokens = String(text || '').trim().split(/\s+/);
  var moves = [];
  for (var i = 0; i < tokens.length; i++) {
    var token = tokens[i];
    if (!token) continue;
    var face = token.charAt(0).toUpperCase();
    var rest = token.slice(1);
    var turns = 1;
    if (rest === "'") turns = 3;
    else if (rest === '2') turns = 2;
    else if (rest === "2'") turns = 2;
    var move = faceToMove(size, face, turns);
    if (move) moves.push(move);
  }
  return moves;
}

function cloneMove(move) {
  return { axis: move.axis, coord: move.coord, amount: move.amount };
}

/** 合并相邻同层转动，抵消可抵消的步骤。 */
function simplifyMoves(moves) {
  var out = [];
  for (var i = 0; i < moves.length; i++) {
    var m = moves[i];
    var amount = normalizeAmount(m.amount);
    if (!amount) continue;
    var last = out.length ? out[out.length - 1] : null;
    if (last && last.axis === m.axis && last.coord === m.coord) {
      var sum = normalizeAmount(last.amount + amount);
      if (!sum) out.pop();
      else last.amount = sum;
    } else {
      out.push({ axis: m.axis, coord: m.coord, amount: amount });
    }
  }
  return out;
}

/** 逆序公式：用于从任意状态一键回到复原。 */
function invertMoves(moves) {
  var out = [];
  for (var i = moves.length - 1; i >= 0; i--) {
    var m = moves[i];
    out.push({ axis: m.axis, coord: m.coord, amount: normalizeAmount(-m.amount) });
  }
  return simplifyMoves(out);
}

function randomChoice(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function generateScramble(size, count) {
  var faces = ['U', 'D', 'R', 'L', 'F', 'B'];
  var total = count || (size === 2 ? 9 : size === 3 ? 18 : 22);
  var moves = [];
  var lastFace = '';
  var beforeLastFace = '';
  var guard = 0;
  while (moves.length < total && guard < total * 20) {
    guard++;
    var face = randomChoice(faces);
    if (face === lastFace) continue;
    // 避免 U D U 这类无意义的来回，让打乱更均匀。
    if (beforeLastFace && face === beforeLastFace) continue;
    var r = Math.random();
    var turns = r < 0.4 ? 1 : r < 0.8 ? 3 : 2;
    moves.push(faceToMove(size, face, turns));
    beforeLastFace = lastFace;
    lastFace = face;
  }
  return moves;
}

function sideInfo(size, axis, coord) {
  var maxCoord = size - 1;
  var minCoord = -maxCoord;
  var depthMax = (maxCoord - coord) / 2 + 1;
  var depthMin = (coord - minCoord) / 2 + 1;
  var maxFace = axis === 'x' ? 'R' : axis === 'y' ? 'U' : 'F';
  var minFace = axis === 'x' ? 'L' : axis === 'y' ? 'D' : 'B';

  if (coord === maxCoord) {
    return { face: maxFace, base: maxFace, cwSign: -1, outer: true, depth: 1, side: 'max' };
  }
  if (coord === minCoord) {
    return { face: minFace, base: minFace, cwSign: 1, outer: true, depth: 1, side: 'min' };
  }
  if (depthMax <= depthMin) {
    return {
      face: maxFace,
      base: maxFace,
      cwSign: -1,
      outer: false,
      depth: depthMax,
      side: 'max',
      prefix: String(depthMax) + maxFace
    };
  }
  return {
    face: minFace,
    base: minFace,
    cwSign: 1,
    outer: false,
    depth: depthMin,
    side: 'min',
    prefix: String(depthMin) + minFace
  };
}

/** 把 move 转为 R / U' / F2 / 2R 形式的记号。 */
function moveLabel(size, move) {
  var info = sideInfo(size, move.axis, move.coord);
  var amount = normalizeAmount(move.amount);
  var base = info.outer ? info.base : info.prefix;
  if (amount === 2 || amount === -2) return base + '2';
  return base + (amount === info.cwSign ? '' : "'");
}

/** 给慢动作界面用的中文说明。 */
function moveDescription(size, move) {
  var info = sideInfo(size, move.axis, move.coord);
  var amount = normalizeAmount(move.amount);
  var layerName;
  if (info.outer) {
    layerName = FACE_NAMES[info.base];
  } else if (info.side === 'max') {
    var fromMax = info.base === 'R' ? '右' : info.base === 'U' ? '上' : '前';
    layerName = '从' + fromMax + '数第 ' + info.depth + ' 层';
  } else {
    var fromMin = info.base === 'L' ? '左' : info.base === 'D' ? '下' : '后';
    layerName = '从' + fromMin + '数第 ' + info.depth + ' 层';
  }
  var turnText;
  if (amount === 2 || amount === -2) turnText = '转 180°';
  else if (amount === info.cwSign) turnText = '顺时针 90°';
  else turnText = '逆时针 90°';
  return layerName + ' · ' + turnText;
}

function moveTokenLabel(size, move) {
  // 面向初学者：内部层也给出标准记号与外层基准面。
  return moveLabel(size, move);
}

module.exports = {
  FACE_COLORS: FACE_COLORS,
  FACE_NAMES: FACE_NAMES,
  FACE_ORDER: FACE_ORDER,
  FACE_BASIS: FACE_BASIS,
  AXIS_INDEX: AXIS_INDEX,
  HALF_BODY: HALF_BODY,
  STICKER_HALF: STICKER_HALF,
  STICKER_RADIUS: STICKER_RADIUS,
  STICKER_OFFSET: STICKER_OFFSET,
  STICKER_SHAPE: STICKER_SHAPE,
  IDENTITY: IDENTITY,
  normalizeAmount: normalizeAmount,
  createCube: createCube,
  getLayerCubies: getLayerCubies,
  exactRotation: exactRotation,
  rotationMatrix: rotationMatrix,
  matrixVec: matrixVec,
  matrixMul: matrixMul,
  applyMove: applyMove,
  isSolved: isSolved,
  faceToMove: faceToMove,
  parseMoves: parseMoves,
  cloneMove: cloneMove,
  simplifyMoves: simplifyMoves,
  invertMoves: invertMoves,
  generateScramble: generateScramble,
  moveLabel: moveLabel,
  moveDescription: moveDescription,
  moveTokenLabel: moveTokenLabel
};
