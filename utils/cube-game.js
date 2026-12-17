/**
 * 方寸魔方 · 3D 魔方舞台
 * 基于 Canvas 2D 的轻量 3D 渲染与手势控制，不依赖 WebGL。
 * 负责：视角旋转、拖动转层、打乱/慢放复原动画队列、状态记录。
 */

var C = require('./cube');

var AXIS_INDEX = C.AXIS_INDEX;
var HALF_BODY = C.HALF_BODY;
var STICKER_OFFSET = C.STICKER_OFFSET;
var STICKER_SHAPE = C.STICKER_SHAPE;
var FACE_ORDER = C.FACE_ORDER;
var FACE_BASIS = C.FACE_BASIS;
var FACE_COLORS = C.FACE_COLORS;

// 视空间主光 + 冷色补光：面法线在视空间下与这两束光求点积得到明暗
var LIGHT = normalize3([-0.30, 0.70, 0.65]);
var LIGHT_FILL = normalize3([0.78, -0.26, 0.58]);
// 高光半程向量（主光 + 视线 [0,0,1]）
var HALF_KEY = normalize3([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);

var RAMP_STEPS = 40;
var RAMP_MIN_FACTOR = 0.45;
var RAMP_MAX_FACTOR = 1.62;

// 每个颜色预生成 41 级明暗色阶：绘制时只做整数查表，不在每帧拼接颜色字符串
var StickerRamps = buildColorRamps({
  U: FACE_COLORS.U, D: FACE_COLORS.D, R: FACE_COLORS.R,
  L: FACE_COLORS.L, F: FACE_COLORS.F, B: FACE_COLORS.B
});
var BodyRamp = buildColorRamp([26, 32, 50]);

var BODY_FACES = FACE_ORDER.map(function (key) {
  var b = FACE_BASIS[key];
  var n = b.normal;
  var u = b.u;
  var v = b.v;
  var corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(function (c) {
    return [
      (n[0] + u[0] * c[0] + v[0] * c[1]) * HALF_BODY,
      (n[1] + u[1] * c[0] + v[1] * c[1]) * HALF_BODY,
      (n[2] + u[2] * c[0] + v[2] * c[1]) * HALF_BODY
    ];
  });
  return { normal: n, corners: corners };
});

/* ---------------- 小工具 ---------------- */

function normalize3(v) {
  var len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function buildColorRamp(rgb) {
  var out = [];
  var span = RAMP_MAX_FACTOR - RAMP_MIN_FACTOR;
  for (var i = 0; i <= RAMP_STEPS; i++) {
    var f = RAMP_MIN_FACTOR + span * i / RAMP_STEPS;
    // 暗部混入一点冷色环境光，避免塑料发灰
    var cool = f < 1 ? (1 - f) * 0.16 : 0;
    var r = rgb[0] * f * (1 - cool) + 46 * cool;
    var g = rgb[1] * f * (1 - cool) + 66 * cool;
    var b = rgb[2] * f * (1 - cool) + 106 * cool;
    out.push('rgb(' + clampByte(r) + ',' + clampByte(g) + ',' + clampByte(b) + ')');
  }
  return out;
}

function buildColorRamps(colorMap) {
  var out = {};
  Object.keys(colorMap).forEach(function (key) {
    var v = colorMap[key];
    out[key] = buildColorRamp(Array.isArray(v) ? v : hexToRgb(v));
  });
  return out;
}

function rampIndexForTone(tone) {
  var t = (tone - RAMP_MIN_FACTOR) / (RAMP_MAX_FACTOR - RAMP_MIN_FACTOR);
  var idx = Math.round(t * RAMP_STEPS);
  return idx < 0 ? 0 : idx > RAMP_STEPS ? RAMP_STEPS : idx;
}

function rampAt(ramp, idx) {
  return ramp[idx < 0 ? 0 : idx > RAMP_STEPS ? RAMP_STEPS : idx];
}

// 面光照：环境光 + 暖主光 + 冷补光（法线均在视空间）
function faceTone(nview) {
  var kd = nview[0] * LIGHT[0] + nview[1] * LIGHT[1] + nview[2] * LIGHT[2];
  if (kd < 0) kd = 0;
  var kf = nview[0] * LIGHT_FILL[0] + nview[1] * LIGHT_FILL[1] + nview[2] * LIGHT_FILL[2];
  if (kf < 0) kf = 0;
  return 0.56 + 0.50 * kd + 0.20 * kf;
}

function faceSpec(nview) {
  var nh = nview[0] * HALF_KEY[0] + nview[1] * HALF_KEY[1] + nview[2] * HALF_KEY[2];
  if (nh <= 0) return 0;
  return Math.pow(nh, 10);
}

// 用二次曲线描出带圆角的投影多边形（倒角塑料块）
function traceRoundedPoly(ctx, flat, radius) {
  var n = flat.length / 2;
  if (n < 3) return;
  for (var i = 0; i < n; i++) {
    var cx = flat[i * 2];
    var cy = flat[i * 2 + 1];
    var pi = (i + n - 1) % n;
    var ni = (i + 1) % n;
    var px = flat[pi * 2];
    var py = flat[pi * 2 + 1];
    var nx = flat[ni * 2];
    var ny = flat[ni * 2 + 1];
    var v1x = px - cx;
    var v1y = py - cy;
    var v2x = nx - cx;
    var v2y = ny - cy;
    var l1 = Math.sqrt(v1x * v1x + v1y * v1y) || 1;
    var l2 = Math.sqrt(v2x * v2x + v2y * v2y) || 1;
    var d1 = Math.min(radius, l1 * 0.42);
    var d2 = Math.min(radius, l2 * 0.42);
    var ax = cx + (v1x / l1) * d1;
    var ay = cy + (v1y / l1) * d1;
    var bx = cx + (v2x / l2) * d2;
    var by = cy + (v2y / l2) * d2;
    if (i === 0) ctx.moveTo(ax, ay); else ctx.lineTo(ax, ay);
    ctx.quadraticCurveTo(cx, cy, bx, by);
  }
  ctx.closePath();
}

// 舞台接触阴影：压扁的径向渐变，alpha 由外到内增强
function drawStageShadow(ctx, x, y, radius, flatten, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, flatten);
  var g = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  g.addColorStop(0, 'rgba(0,2,8,' + alpha + ')');
  g.addColorStop(0.52, 'rgba(0,2,8,' + (alpha * 0.45).toFixed(3) + ')');
  g.addColorStop(1, 'rgba(0,2,8,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function easeInOutCubic(t) {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function pointInPolygon(flat, x, y) {
  var inside = false;
  var n = flat.length / 2;
  for (var i = 0, j = n - 1; i < n; j = i++) {
    var xi = flat[i * 2];
    var yi = flat[i * 2 + 1];
    var xj = flat[j * 2];
    var yj = flat[j * 2 + 1];
    var intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function rotationX(angle) {
  var c = Math.cos(angle);
  var s = Math.sin(angle);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

function rotationY(angle) {
  var c = Math.cos(angle);
  var s = Math.sin(angle);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

/* ---------------- CubeGame ---------------- */

function CubeGame(options) {
  options = options || {};
  this.canvas = options.canvas || null;
  this.ctx = options.ctx || null;
  this.width = options.width || 320;
  this.height = options.height || 320;
  this.dpr = options.dpr || 1;
  this.onStateChange = options.onStateChange || function () {};
  this.onCommit = options.onCommit || function () {};
  this.onQueueIdle = options.onQueueIdle || function () {};
  this.onRestoreDone = options.onRestoreDone || function () {};

  this.size = options.size || 3;
  this.cube = C.createCube(this.size);
  this.history = [];

  this.queue = [];
  this.anim = null;
  this.snap = null;
  this.drag = null;
  this.restoreActive = false;
  this.restoreInfo = null;
  this.fastRestore = false;
  this.paused = false;
  // 按步还原：每完成一步后停住，等待用户点「下一步」
  this.stepMode = false;
  this.stepWaiting = false;
  this.locked = false;
  this.hidden = false;
  this.inputMode = 'turn';

  this.baseYaw = -0.6;
  this.basePitch = 0.36;
  this.yaw = this.baseYaw;
  this.pitch = this.basePitch;
  this.camTween = null;
  this.inertia = null;

  this.scale = 0;
  this.pickFaces = [];
  this.lastNow = 0;
  this.running = false;
  this.rafId = null;
  this._tick = this._tick.bind(this);
  this._frameRequest = this._frameRequest.bind(this);
  this._frameCancel = this._frameCancel.bind(this);
  this._docNow = options.now || function () { return Date.now(); };
}

CubeGame.prototype.now = function () {
  return this._docNow();
};

CubeGame.prototype._frameRequest = function (cb) {
  if (this.canvas && typeof this.canvas.requestAnimationFrame === 'function') {
    return this.canvas.requestAnimationFrame(cb);
  }
  return setTimeout(function () { cb(Date.now()); }, 16);
};

CubeGame.prototype._frameCancel = function (id) {
  if (id === null || id === undefined) return;
  if (this.canvas && typeof this.canvas.cancelAnimationFrame === 'function') {
    this.canvas.cancelAnimationFrame(id);
  } else {
    clearTimeout(id);
  }
};

CubeGame.prototype.start = function () {
  if (this.running) return;
  this.running = true;
  this.lastNow = 0;
  this.rafId = this._frameRequest(this._tick);
};

CubeGame.prototype.stop = function () {
  this.running = false;
  this._frameCancel(this.rafId);
  this.rafId = null;
};

CubeGame.prototype.resize = function (width, height) {
  if (!width || !height) return;
  this.width = width;
  this.height = height;
};

CubeGame.prototype.setLocked = function (locked) {
  this.locked = !!locked;
  if (locked) {
    this.drag = null;
    this.inertia = null;
  }
};

CubeGame.prototype.setHidden = function (hidden) {
  this.hidden = !!hidden;
  if (this.hidden) this.clearStage();
};

CubeGame.prototype.clearStage = function () {
  var ctx = this.ctx;
  if (!ctx) return;
  try { ctx.clearRect(0, 0, this.width, this.height); } catch (e) {}
};

CubeGame.prototype.setInputMode = function (mode) {
  this.inputMode = mode === 'view' ? 'view' : 'turn';
};

CubeGame.prototype.emitState = function () {
  this.onStateChange(this.getSnapshot());
};

CubeGame.prototype.getSnapshot = function () {
  var self = this;
  return {
    size: this.size,
    solved: C.isSolved(this.cube),
    busy: this.isBusy(),
    history: this.history.map(function (m) {
      return { axis: m.axis, coord: m.coord, amount: m.amount, label: C.moveLabel(self.size, m) };
    }),
    restore: this.restoreActive && this.restoreInfo ? {
      active: true,
      paused: !!this.restoreInfo.paused,
      total: this.restoreInfo.total,
      done: this.restoreInfo.done,
      current: this.restoreInfo.current,
      label: this.restoreInfo.label || '',
      desc: this.restoreInfo.desc || '',
      stepMode: !!this.restoreInfo.stepMode,
      waiting: !!this.restoreInfo.waiting
    } : null
  };
};

CubeGame.prototype.isBusy = function () {
  return !!(this.anim || this.queue.length || this.restoreActive || this.snap);
};

CubeGame.prototype.isSolved = function () {
  return C.isSolved(this.cube);
};

CubeGame.prototype.getHistory = function () {
  return this.history.map(C.cloneMove);
};

CubeGame.prototype.getCubeState = function () {
  return this.cube;
};

CubeGame.prototype.setSize = function (size) {
  this.size = size;
  this.resetCube();
  this.yaw = this.baseYaw;
  this.pitch = this.basePitch;
  this.camTween = null;
  this.inertia = null;
  this.scale = 0;
  this.emitState();
};

CubeGame.prototype.resetCube = function () {
  this.cube = C.createCube(this.size);
  this.history = [];
  this.queue = [];
  this.anim = null;
  this.snap = null;
  this.drag = null;
  this.paused = false;
  this.fastRestore = false;
  this.stepMode = false;
  this.stepWaiting = false;
  this.inertia = null;
  this.restoreActive = false;
  this.restoreInfo = null;
  this.emitState();
};

CubeGame.prototype.clearHistory = function () {
  this.history = [];
};

CubeGame.prototype.resetView = function (immediate) {
  if (immediate) {
    this.yaw = this.baseYaw;
    this.pitch = this.basePitch;
    this.camTween = null;
    this.inertia = null;
    return;
  }
  var turns = Math.round((this.yaw - this.baseYaw) / (Math.PI * 2));
  this.camTween = {
    yaw0: this.yaw,
    pitch0: this.pitch,
    yaw1: this.baseYaw + turns * Math.PI * 2,
    pitch1: this.basePitch,
    elapsed: 0,
    duration: 420
  };
  this.inertia = null;
};

/* ---------------- 历史与动画队列 ---------------- */

CubeGame.prototype.pushHistory = function (move) {
  var amount = C.normalizeAmount(move.amount);
  if (!amount) return;
  var last = this.history.length ? this.history[this.history.length - 1] : null;
  if (last && last.axis === move.axis && last.coord === move.coord) {
    var sum = C.normalizeAmount(last.amount + amount);
    if (!sum) this.history.pop();
    else last.amount = sum;
  } else {
    this.history.push(C.cloneMove(move));
  }
};

CubeGame.prototype._applyExactFromSnapshots = function (affected, axis, amount) {
  var rot = C.exactRotation(axis, amount);
  for (var i = 0; i < affected.length; i++) {
    var s = affected[i];
    var p = C.matrixVec(rot, [s.pos[0] / 2, s.pos[1] / 2, s.pos[2] / 2]);
    s.cubie.pos = [Math.round(p[0] * 2), Math.round(p[1] * 2), Math.round(p[2] * 2)];
    var o = C.matrixMul(rot, s.orient);
    for (var k = 0; k < 9; k++) o[k] = Math.round(o[k]);
    s.cubie.orient = o;
  }
};

CubeGame.prototype.enqueueMoves = function (moves, source, duration, meta) {
  for (var i = 0; i < moves.length; i++) {
    this.queue.push({
      move: C.cloneMove(moves[i]),
      source: source || 'user',
      duration: duration || 150,
      meta: meta || null
    });
  }
  if (!this.anim && this.queue.length) this._startNext();
};

CubeGame.prototype._startNext = function () {
  if (this.anim) return;
  if (!this.queue.length) {
    this._handleQueueEnd();
    return;
  }
  var item = this.queue.shift();
  var idx = AXIS_INDEX[item.move.axis];
  var affected = [];
  for (var i = 0; i < this.cube.cubies.length; i++) {
    var cubie = this.cube.cubies[i];
    if (cubie.pos[idx] === item.move.coord) {
      affected.push({ cubie: cubie, pos: cubie.pos.slice(), orient: cubie.orient.slice() });
    }
  }
  var label = C.moveLabel(this.size, item.move);
  var desc = C.moveDescription(this.size, item.move);
  this.anim = {
    move: C.cloneMove(item.move),
    axis: item.move.axis,
    affected: affected,
    source: item.source,
    meta: item.meta,
    toAngle: C.normalizeAmount(item.move.amount) * Math.PI / 2,
    elapsed: 0,
    duration: item.duration,
    label: label,
    desc: desc
  };
  if (item.source === 'restore' && this.restoreInfo) {
    this.restoreInfo.current = this.restoreInfo.done + 1;
    this.restoreInfo.label = label;
    this.restoreInfo.desc = desc;
  }
  this.emitState();
};

CubeGame.prototype._finishAnim = function () {
  var anim = this.anim;
  if (!anim) return;
  this.anim = null;
  this._applyExactFromSnapshots(anim.affected, anim.axis, anim.move.amount);
  this.pushHistory(anim.move);
  if (anim.source === 'restore' && this.restoreInfo) {
    this.restoreInfo.done = Math.min(this.restoreInfo.total, this.restoreInfo.done + 1);
    this.restoreInfo.current = this.restoreInfo.done;
  }
  if (!(anim.source === 'restore' && this.fastRestore)) {
    this.onCommit(C.cloneMove(anim.move), anim.source, anim.meta);
  }
  this.emitState();
  if (anim.source === 'restore' && this.restoreActive) {
    if (this.queue.length) {
      if (this.stepMode && !this.fastRestore) {
        // 按步模式：这一步完成就停住，等用户主动点「下一步」
        this.stepWaiting = true;
        if (this.restoreInfo) {
          this.restoreInfo.stepMode = true;
          this.restoreInfo.waiting = true;
        }
        this.emitState();
      } else {
        this._startNext();
      }
    } else {
      this._completeRestore(this.fastRestore);
    }
  } else if (this.queue.length) {
    this._startNext();
  } else {
    this._handleQueueEnd();
  }
};

CubeGame.prototype._handleQueueEnd = function () {
  if (this.restoreActive) {
    this._completeRestore(false);
    return;
  }
  this.onQueueIdle();
  this.emitState();
};

CubeGame.prototype.startRestore = function (moves, options) {
  options = options || {};
  if (this.isBusy() || !moves || !moves.length) return false;
  this.drag = null;
  this.inertia = null;
  this.paused = false;
  this.fastRestore = false;
  this.stepMode = !!options.step;
  this.stepWaiting = false;
  this.queue = [];
  this.anim = null;
  this.restoreActive = true;
  var total = moves.length;
  // 步骤越多单步节奏越紧凑，保证整段还原大约在半分钟上下看完
  var base = options.slow === false ? 160
    : (total > 90 ? 200 : total > 60 ? 250 : total > 32 ? 330 : total > 22 ? 420 : 500);
  this.restoreInfo = {
    total: total,
    done: 0,
    current: 0,
    label: '',
    desc: '',
    paused: false,
    stepMode: this.stepMode,
    waiting: false,
    stepped: this.stepMode
  };
  for (var i = 0; i < total; i++) {
    var m = C.cloneMove(moves[i]);
    var d = base * (Math.abs(m.amount) === 2 ? 1.3 : 1);
    this.queue.push({ move: m, source: 'restore', duration: Math.round(d), meta: null });
  }
  this._startNext();
  return true;
};

CubeGame.prototype._completeRestore = function (skipped) {
  if (!this.restoreActive) return;
  var info = this.restoreInfo || { total: 0, done: 0 };
  this.restoreActive = false;
  this.paused = false;
  this.fastRestore = false;
  this.stepMode = false;
  this.stepWaiting = false;
  this.anim = null;
  this.queue = [];
  this.restoreInfo = null;
  this.history = [];
  var result = {
    total: info.total,
    done: info.done,
    skipped: !!skipped,
    stepMode: !!info.stepMode,
    stepped: !!info.stepped
  };
  this.emitState();
  this.onRestoreDone(result);
};

CubeGame.prototype.togglePause = function () {
  if (!this.restoreActive || this.stepWaiting) return;
  this.paused = !this.paused;
  if (this.restoreInfo) this.restoreInfo.paused = this.paused;
  this.emitState();
};

// 跳过剩余：不是直接跳到复原，而是把剩下的步骤加速播放完，仍然一步一步转到位
CubeGame.prototype.skipRestore = function () {
  if (!this.restoreActive) return;
  var wasWaiting = this.stepWaiting;
  this.paused = false;
  this.fastRestore = true;
  this.stepWaiting = false;
  if (wasWaiting && this.restoreInfo) this.restoreInfo.stepped = true;
  if (this.restoreInfo) {
    this.restoreInfo.waiting = false;
    this.restoreInfo.paused = false;
  }
  if (this.anim) {
    this.anim.duration = Math.min(this.anim.duration, this.anim.elapsed + 36);
  }
  for (var i = 0; i < this.queue.length; i++) {
    this.queue[i].duration = 28;
  }
  // 按步等待时没有正在播放的动画，需要显式把队列接着跑起来
  if (wasWaiting && !this.anim && this.queue.length) this._startNext();
  this.emitState();
};

// 按步模式：走完一步后由用户主动触发下一步
CubeGame.prototype.stepRestore = function () {
  if (!this.restoreActive || !this.stepWaiting) return false;
  this.stepWaiting = false;
  if (this.restoreInfo) {
    this.restoreInfo.waiting = false;
    this.restoreInfo.stepped = true;
  }
  if (this.queue.length) this._startNext();
  else this._completeRestore(false);
  this.emitState();
  return true;
};

// 还原途中切换「按步 / 自动」：切到自动会立即接着播完剩余步骤
CubeGame.prototype.setRestoreMode = function (step) {
  if (!this.restoreActive) return false;
  this.stepMode = !!step;
  if (this.restoreInfo) {
    this.restoreInfo.stepMode = this.stepMode;
    if (step && this.restoreInfo.waiting) this.restoreInfo.stepped = true;
  }
  if (!this.stepMode && this.stepWaiting) {
    this.stepWaiting = false;
    if (this.restoreInfo) this.restoreInfo.waiting = false;
    if (!this.anim && this.queue.length) this._startNext();
  }
  this.emitState();
  return true;
};

/* ---------------- 相机与每帧更新 ---------------- */

CubeGame.prototype._camera = function () {
  return C.matrixMul(rotationX(this.pitch), rotationY(this.yaw));
};

CubeGame.prototype._cameraConfig = function () {
  var V = this._camera();
  var half = this.size / 2;
  var extX = half * (Math.abs(V[0]) + Math.abs(V[1]) + Math.abs(V[2]));
  var extY = half * (Math.abs(V[3]) + Math.abs(V[4]) + Math.abs(V[5]));
  var w = this.width;
  var h = this.height;
  var targetScale = Math.min((w * 0.86) / (2 * extX + 1e-6), (h * 0.80) / (2 * extY + 1e-6)) * 0.93;
  if (!this.scale) this.scale = targetScale;
  var camDist = this.size * 3.4 + 2.6;
  return {
    V: V,
    cx: w / 2,
    cy: h * 0.5,
    camDist: camDist,
    scale: this.scale
  };
};

CubeGame.prototype._project = function (world, cam) {
  var v = C.matrixVec(cam.V, world);
  var f = cam.camDist / (cam.camDist - v[2]);
  return [cam.cx + v[0] * f * cam.scale, cam.cy - v[1] * f * cam.scale];
};

CubeGame.prototype._tick = function (now) {
  if (!this.running) return;
  if (!this.lastNow) this.lastNow = now;
  var dt = clamp(now - this.lastNow, 0, 64);
  this.lastNow = now;

  // 相机缓动
  if (this.camTween) {
    var tw = this.camTween;
    tw.elapsed += dt;
    var tt = easeInOutCubic(tw.elapsed / tw.duration);
    this.yaw = tw.yaw0 + (tw.yaw1 - tw.yaw0) * tt;
    this.pitch = tw.pitch0 + (tw.pitch1 - tw.pitch0) * tt;
    if (tw.elapsed >= tw.duration) this.camTween = null;
  } else if (this.inertia) {
    var k = Math.pow(0.93, dt / 16);
    this.yaw += this.inertia.yaw * dt;
    this.pitch = clamp(this.pitch + this.inertia.pitch * dt, -1.32, 1.32);
    this.inertia.yaw *= k;
    this.inertia.pitch *= k;
    if (Math.abs(this.inertia.yaw) < 0.00003 && Math.abs(this.inertia.pitch) < 0.00003) {
      this.inertia = null;
    }
  }

  // 面板转动
  if (this.anim && !this.paused) {
    this.anim.elapsed += dt;
    if (this.anim.elapsed >= this.anim.duration) {
      this.anim.elapsed = this.anim.duration;
      this._finishAnim();
    }
  }

  // 拖动松手后的回弹 / 吸附
  if (this.snap) {
    this.snap.elapsed += dt;
    if (this.snap.elapsed >= this.snap.duration) {
      this._finishSnap();
    }
  }

  // 平滑缩放
  if (this.scale && this.width) {
    var half = this.size / 2;
    var V = this._camera();
    var extX = half * (Math.abs(V[0]) + Math.abs(V[1]) + Math.abs(V[2]));
    var extY = half * (Math.abs(V[3]) + Math.abs(V[4]) + Math.abs(V[5]));
    var target = Math.min((this.width * 0.86) / (2 * extX + 1e-6), (this.height * 0.80) / (2 * extY + 1e-6)) * 0.93;
    this.scale += (target - this.scale) * Math.min(1, dt / 90);
  }

  this._draw();
  this.rafId = this._frameRequest(this._tick);
};

CubeGame.prototype._finishSnap = function () {
  var snap = this.snap;
  if (!snap) return;
  this.snap = null;
  if (snap.amount) {
    this._applyExactFromSnapshots(snap.affected, snap.axis, snap.amount);
    var move = { axis: snap.axis, coord: snap.coord, amount: snap.amount };
    this.pushHistory(move);
    this.onCommit(move, 'user', null);
  }
  this.emitState();
};

CubeGame.prototype._getDrawRotation = function (now) {
  if (this.anim) {
    var t = clamp(this.anim.elapsed / this.anim.duration, 0, 1);
    return {
      axis: this.anim.axis,
      affected: this.anim.affected,
      angle: easeInOutCubic(t) * this.anim.toAngle
    };
  }
  if (this.snap) {
    var st = clamp(this.snap.elapsed / this.snap.duration, 0, 1);
    return {
      axis: this.snap.axis,
      affected: this.snap.affected,
      angle: this.snap.fromAngle + (this.snap.toAngle - this.snap.fromAngle) * easeOutCubic(st)
    };
  }
  if (this.drag && this.drag.mode === 'layer') {
    return {
      axis: this.drag.axis,
      affected: this.drag.affected,
      angle: this.drag.angle
    };
  }
  return null;
};

/* ---------------- 绘制 ---------------- */

CubeGame.prototype._draw = function () {
  var ctx = this.ctx;
  if (!ctx) return;
  var w = this.width;
  var h = this.height;
  ctx.clearRect(0, 0, w, h);
  // 结算弹层打开时让出舞台：canvas 在部分真机/模拟器上会盖住普通 view 弹层
  if (this.hidden) return;

  var cam = this._cameraConfig();
  var V = cam.V;
  var camDist = cam.camDist;

  // 舞台投影：紧贴的接触阴影 + 向外扩散的环境阴影，略向受光反方向偏移
  var unit = Math.min(w, h);
  var groundY = cam.cy + Math.min(h * 0.36, this.scale * this.size * 0.46);
  drawStageShadow(ctx, cam.cx + this.scale * 0.10, groundY, unit * 0.255, 0.30, 0.46);
  drawStageShadow(ctx, cam.cx, groundY + unit * 0.012, unit * 0.385, 0.235, 0.25);

  var rot = this._getDrawRotation();
  var rotSnapMap = null;
  var rotMat = null;
  if (rot) {
    rotSnapMap = {};
    for (var a = 0; a < rot.affected.length; a++) {
      rotSnapMap[rot.affected[a].cubie.id] = rot.affected[a];
    }
    rotMat = C.rotationMatrix(rot.axis, rot.angle);
  }

  var items = [];
  for (var i = 0; i < this.cube.cubies.length; i++) {
    var cubie = this.cube.cubies[i];
    var snap = rotSnapMap ? rotSnapMap[cubie.id] : null;
    var px, py, pz, orient;
    if (snap) {
      var lp = C.matrixVec(rotMat, [snap.pos[0] / 2, snap.pos[1] / 2, snap.pos[2] / 2]);
      px = lp[0]; py = lp[1]; pz = lp[2];
      orient = C.matrixMul(rotMat, snap.orient);
    } else {
      px = cubie.pos[0] / 2; py = cubie.pos[1] / 2; pz = cubie.pos[2] / 2;
      orient = cubie.orient;
    }
    var cv = C.matrixVec(V, [px, py, pz]);
    items.push({
      cubie: cubie,
      world: [px, py, pz],
      orient: orient,
      view: cv,
      depth: cv[2]
    });
  }
  items.sort(function (a, b) { return a.depth - b.depth; });

  var pickFaces = [];
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (var it = 0; it < items.length; it++) {
    var item = items[it];
    this._drawCubie(ctx, item, cam, pickFaces);
  }

  pickFaces.sort(function (a, b) { return b.depth - a.depth; });
  this.pickFaces = pickFaces;
};

CubeGame.prototype._drawCubie = function (ctx, item, cam, pickFaces) {
  var V = cam.V;
  var camDist = cam.camDist;
  var world = item.world;
  var orient = item.orient;
  var cubie = item.cubie;
  var scale = cam.scale;
  var f, k;

  // 1) 深色塑料本体：外圈为受光倒角，内凹面填基础塑料色
  for (f = 0; f < BODY_FACES.length; f++) {
    var face = BODY_FACES[f];
    var nview = C.matrixVec(V, C.matrixVec(orient, face.normal));
    var fcWorld = C.matrixVec(orient, [face.normal[0] * HALF_BODY, face.normal[1] * HALF_BODY, face.normal[2] * HALF_BODY]);
    var fcv = [item.view[0] + C.matrixVec(V, fcWorld)[0], item.view[1] + C.matrixVec(V, fcWorld)[1], item.view[2] + C.matrixVec(V, fcWorld)[2]];
    var toCamX = -fcv[0], toCamY = -fcv[1], toCamZ = camDist - fcv[2];
    if (nview[0] * toCamX + nview[1] * toCamY + nview[2] * toCamZ <= 0.01) continue;

    var bodyPts = [];
    for (k = 0; k < 4; k++) {
      var lc = face.corners[k];
      var lw = C.matrixVec(orient, lc);
      var wp = [world[0] + lw[0], world[1] + lw[1], world[2] + lw[2]];
      var vp = C.matrixVec(V, wp);
      var pf = camDist / (camDist - vp[2]);
      bodyPts.push(cam.cx + vp[0] * pf * scale, cam.cy - vp[1] * pf * scale);
    }

    var bx0 = Math.min(bodyPts[0], bodyPts[2], bodyPts[4], bodyPts[6]);
    var by0 = Math.min(bodyPts[1], bodyPts[3], bodyPts[5], bodyPts[7]);
    var bx1 = Math.max(bodyPts[0], bodyPts[2], bodyPts[4], bodyPts[6]);
    var by1 = Math.max(bodyPts[1], bodyPts[3], bodyPts[5], bodyPts[7]);
    var edgeW = Math.sqrt(Math.pow(bodyPts[2] - bodyPts[0], 2) + Math.pow(bodyPts[3] - bodyPts[1], 2));
    var edgeH = Math.sqrt(Math.pow(bodyPts[4] - bodyPts[2], 2) + Math.pow(bodyPts[5] - bodyPts[3], 2));
    var bodyRadius = Math.min(edgeW, edgeH) * 0.10;

    var kd = nview[0] * LIGHT[0] + nview[1] * LIGHT[1] + nview[2] * LIGHT[2];
    if (kd < 0) kd = 0;
    var kf = nview[0] * LIGHT_FILL[0] + nview[1] * LIGHT_FILL[1] + nview[2] * LIGHT_FILL[2];
    if (kf < 0) kf = 0;
    var bLevel = rampIndexForTone(0.50 + 0.50 * kd + 0.22 * kf);

    // 外圈倒角：左上受光、右下背光
    var bevelGrad = ctx.createLinearGradient(bx0, by0, bx1, by1);
    bevelGrad.addColorStop(0, rampAt(BodyRamp, bLevel + 9));
    bevelGrad.addColorStop(0.46, rampAt(BodyRamp, bLevel + 3));
    bevelGrad.addColorStop(1, rampAt(BodyRamp, bLevel - 5));
    ctx.beginPath();
    traceRoundedPoly(ctx, bodyPts, bodyRadius);
    ctx.fillStyle = bevelGrad;
    ctx.fill();

    // 内凹面：向中心收一点，填基础塑料色
    var bmx = (bodyPts[0] + bodyPts[2] + bodyPts[4] + bodyPts[6]) / 4;
    var bmy = (bodyPts[1] + bodyPts[3] + bodyPts[5] + bodyPts[7]) / 4;
    var inset = 0.84;
    var innerPts = [];
    for (k = 0; k < 4; k++) {
      innerPts.push(bmx + (bodyPts[k * 2] - bmx) * inset, bmy + (bodyPts[k * 2 + 1] - bmy) * inset);
    }
    ctx.beginPath();
    traceRoundedPoly(ctx, innerPts, bodyRadius * 0.62);
    ctx.fillStyle = rampAt(BodyRamp, bLevel);
    ctx.fill();

    // 缝隙压边
    ctx.beginPath();
    traceRoundedPoly(ctx, bodyPts, bodyRadius);
    ctx.strokeStyle = 'rgba(2,5,11,0.55)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // 2) 彩色贴纸：左上受光高光 → 右下暗部的缎面渐变
  for (var s = 0; s < cubie.stickers.length; s++) {
    var sticker = cubie.stickers[s];
    var wn = C.matrixVec(orient, sticker.normal);
    var nviewS = C.matrixVec(V, wn);
    var normalOffset = C.matrixVec(orient, [
      sticker.normal[0] * STICKER_OFFSET,
      sticker.normal[1] * STICKER_OFFSET,
      sticker.normal[2] * STICKER_OFFSET
    ]);
    var scv = C.matrixVec(V, [world[0] + normalOffset[0], world[1] + normalOffset[1], world[2] + normalOffset[2]]);
    var tx = -scv[0], ty = -scv[1], tz = camDist - scv[2];
    if (nviewS[0] * tx + nviewS[1] * ty + nviewS[2] * tz <= 0.015) continue;

    var flat = [];
    ctx.beginPath();
    for (k = 0; k < STICKER_SHAPE.length; k++) {
      var p2 = STICKER_SHAPE[k];
      var lx = sticker.normal[0] * STICKER_OFFSET + sticker.u[0] * p2[0] + sticker.v[0] * p2[1];
      var ly = sticker.normal[1] * STICKER_OFFSET + sticker.u[1] * p2[0] + sticker.v[1] * p2[1];
      var lz = sticker.normal[2] * STICKER_OFFSET + sticker.u[2] * p2[0] + sticker.v[2] * p2[1];
      var ow = C.matrixVec(orient, [lx, ly, lz]);
      var sv = C.matrixVec(V, [world[0] + ow[0], world[1] + ow[1], world[2] + ow[2]]);
      var sf = camDist / (camDist - sv[2]);
      var px = cam.cx + sv[0] * sf * scale;
      var py = cam.cy - sv[1] * sf * scale;
      flat.push(px, py);
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();

    var sx0 = flat[0], sy0 = flat[1], sx1 = flat[0], sy1 = flat[1];
    for (k = 2; k < flat.length; k += 2) {
      if (flat[k] < sx0) sx0 = flat[k];
      if (flat[k] > sx1) sx1 = flat[k];
      if (flat[k + 1] < sy0) sy0 = flat[k + 1];
      if (flat[k + 1] > sy1) sy1 = flat[k + 1];
    }

    var ramp = StickerRamps[sticker.colorKey];
    var spec = faceSpec(nviewS);
    var baseIdx = rampIndexForTone(faceTone(nviewS) + 0.035);
    var hiIdx = baseIdx + 3 + Math.round(spec * 9);
    var grad = ctx.createLinearGradient(sx0, sy0, sx1, sy1);
    grad.addColorStop(0, rampAt(ramp, hiIdx));
    grad.addColorStop(0.42, rampAt(ramp, baseIdx + 1));
    grad.addColorStop(0.72, rampAt(ramp, baseIdx - 3));
    grad.addColorStop(1, rampAt(ramp, baseIdx - 8));
    ctx.fillStyle = grad;
    ctx.fill();

    // 贴纸薄边高光
    ctx.strokeStyle = 'rgba(255,255,255,0.20)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    pickFaces.push({
      flat: flat,
      cubie: cubie,
      sticker: sticker,
      depth: item.depth
    });
  }
};

/* ---------------- 拾取与手势 ---------------- */

CubeGame.prototype.pickAt = function (x, y) {
  var faces = this.pickFaces;
  for (var i = 0; i < faces.length; i++) {
    if (pointInPolygon(faces[i].flat, x, y)) return faces[i];
  }
  return null;
};

CubeGame.prototype._projectWithCurrentCam = function (world) {
  var cam = this._cameraConfig();
  return this._project(world, cam);
};

CubeGame.prototype.onTouchStart = function (points) {
  if (this.locked) return;
  if (!points || !points.length) return;

  // 还原期间（含按步观察）只允许旋转视角，不允许转层，避免打乱还原序列。
  // 必须放在 anim/queue/snap 忙碌判断之前：还原时队列里始终有剩余步骤，
  // 按步等待时也没有正在播放的动画，否则会被忙碌判断挡住而无法转视角。
  if (this.restoreActive) {
    this.camTween = null;
    this.inertia = null;
    if (this.drag) this.drag = null;
    this._startOrbit(points);
    return;
  }

  if (this.anim || this.queue.length || this.snap) return;

  this.camTween = null;
  this.inertia = null;

  // 已有触点（例如第二根手指落下）：取消当前拖动，切换为视角旋转
  if (this.drag) this.drag = null;
  if (points.length >= 2 || this.inputMode === 'view') {
    this._startOrbit(points);
    return;
  }
  var p = points[0];
  var hit = this.pickAt(p.x, p.y);
  if (hit) {
    this.drag = {
      mode: 'layerPending',
      hit: hit,
      startX: p.x,
      startY: p.y
    };
  } else {
    this._startOrbit(points);
  }
};

CubeGame.prototype._centroid = function (points) {
  if (points.length >= 2) {
    return {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2
    };
  }
  return { x: points[0].x, y: points[0].y };
};

CubeGame.prototype._startOrbit = function (points) {
  var c = this._centroid(points);
  this.drag = {
    mode: 'orbit',
    lastX: c.x,
    lastY: c.y,
    lastTime: this.now(),
    velYaw: 0,
    velPitch: 0,
    fingers: Math.min(2, points.length)
  };
};

CubeGame.prototype._beginLayerDrag = function (drag, current) {
  var hit = drag.hit;
  var cubie = hit.cubie;
  var sticker = hit.sticker;
  var dx = current.x - drag.startX;
  var dy = current.y - drag.startY;
  var dragLen = Math.sqrt(dx * dx + dy * dy);
  if (dragLen < 1) return;

  var cam = this._cameraConfig();
  var worldNormal = C.matrixVec(cubie.orient, sticker.normal);
  var centerWorld = [cubie.pos[0] / 2, cubie.pos[1] / 2, cubie.pos[2] / 2];
  var p0 = this._project(centerWorld, cam);

  var best = null;
  var axes = ['x', 'y', 'z'];
  for (var a = 0; a < 3; a++) {
    var idx = a;
    if (Math.abs(worldNormal[idx]) > 0.5) continue;
    for (var sgn = -1; sgn <= 1; sgn += 2) {
      var m = [0, 0, 0];
      m[idx] = sgn;
      var p1 = this._project([centerWorld[0] + m[0] * 0.4, centerWorld[1] + m[1] * 0.4, centerWorld[2] + m[2] * 0.4], cam);
      var sx = p1[0] - p0[0];
      var sy = p1[1] - p0[1];
      var len = Math.sqrt(sx * sx + sy * sy) || 1;
      var dot = (dx * sx + dy * sy) / len;
      if (!best || dot > best.dot) {
        best = { m: m, dot: dot, axisIdx: idx, dirX: sx / len, dirY: sy / len };
      }
    }
  }
  if (!best) {
    this.drag = null;
    return;
  }

  // r = n × m：绕 r 的正向旋转，会把该面上的点朝 m 方向推
  var r = cross3(worldNormal, best.m);
  var rotAxisIdx = 0;
  for (var q = 0; q < 3; q++) {
    if (Math.abs(r[q]) > 0.5) { rotAxisIdx = q; break; }
  }
  var sign = r[rotAxisIdx] > 0 ? 1 : -1;
  var axisName = axes[rotAxisIdx];
  var coord = cubie.pos[rotAxisIdx];

  var affected = [];
  for (var i = 0; i < this.cube.cubies.length; i++) {
    var c = this.cube.cubies[i];
    if (c.pos[rotAxisIdx] === coord) {
      affected.push({ cubie: c, pos: c.pos.slice(), orient: c.orient.slice() });
    }
  }
  if (!affected.length) {
    this.drag = null;
    return;
  }

  // 屏幕上的正向旋转切线方向（与世界方向 m 一致）
  var quarterPx = Math.max(34, this.scale * 0.82);
  this.drag = {
    mode: 'layer',
    axis: axisName,
    coord: coord,
    sign: sign,
    affected: affected,
    angle: 0,
    startX: drag.startX,
    startY: drag.startY,
    screenX: best.dirX,
    screenY: best.dirY,
    quarterPx: quarterPx
  };
};

CubeGame.prototype.onTouchMove = function (points) {
  if (!points || !points.length) return;
  var drag = this.drag;
  if (!drag) return;

  if (drag.mode === 'orbit') {
    var c = this._centroid(points);
    var now = this.now();
    var dt = Math.max(1, now - drag.lastTime);
    var dx = c.x - drag.lastX;
    var dy = c.y - drag.lastY;
    var kx = 0.0082;
    var ky = 0.0072;
    this.yaw += dx * kx;
    this.pitch = clamp(this.pitch + dy * ky, -1.32, 1.32);
    var ay = dx * kx;
    var ap = dy * ky;
    // 平滑速度，避免松手时突然甩飞
    drag.velYaw = drag.velYaw * 0.45 + (ay / dt) * 0.55;
    drag.velPitch = drag.velPitch * 0.45 + (ap / dt) * 0.55;
    drag.lastX = c.x;
    drag.lastY = c.y;
    drag.lastTime = now;
    drag.movedAt = now;
    return;
  }

  var p = points[0];
  if (!p) return;

  if (drag.mode === 'layerPending') {
    var mdx = p.x - drag.startX;
    var mdy = p.y - drag.startY;
    if (mdx * mdx + mdy * mdy < 30) return;
    this._beginLayerDrag(drag, p);
    drag = this.drag;
    if (!drag || drag.mode !== 'layer') return;
  }

  if (drag.mode === 'layer') {
    var along = (p.x - drag.startX) * drag.screenX + (p.y - drag.startY) * drag.screenY;
    // drag.axis 是正轴名，而真正的旋转轴是 sign * axis；不乘 sign 会让左/上拖动转成右/下。
    var signed = along * (drag.sign || 1);
    drag.angle = clamp(signed / drag.quarterPx * (Math.PI / 2), -1.72, 1.72);
  }
};

CubeGame.prototype.onTouchEnd = function (points) {
  var drag = this.drag;
  if (!drag) return;
  points = points || [];

  if (drag.mode === 'layerPending') {
    this.drag = null;
    return;
  }

  if (drag.mode === 'layer') {
    var angle = drag.angle;
    var amount = 0;
    if (angle > Math.PI / 4) amount = 1;
    else if (angle < -Math.PI / 4) amount = -1;
    this.drag = null;
    if (amount === 0) {
      // 回弹到 0
      this.snap = {
        axis: drag.axis,
        coord: drag.coord,
        affected: drag.affected,
        fromAngle: angle,
        toAngle: 0,
        elapsed: 0,
        duration: 140,
        amount: 0
      };
    } else {
      var target = amount * Math.PI / 2;
      var remain = Math.min(1, Math.abs(target - angle) / (Math.PI / 2));
      this.snap = {
        axis: drag.axis,
        coord: drag.coord,
        affected: drag.affected,
        fromAngle: angle,
        toAngle: target,
        elapsed: 0,
        duration: Math.round(80 + 110 * remain),
        amount: amount
      };
    }
    return;
  }

  if (drag.mode === 'orbit') {
    if (points.length) {
      // 双指松开一指：用剩下手指继续旋转
      var c = this._centroid(points);
      drag.lastX = c.x;
      drag.lastY = c.y;
      drag.lastTime = this.now();
      drag.velYaw = 0;
      drag.velPitch = 0;
      return;
    }
    var idle = this.now() - (drag.movedAt || drag.lastTime || this.now());
    if (idle < 90) {
      this.inertia = {
        yaw: clamp(drag.velYaw * 0.10, -0.0065, 0.0065),
        pitch: clamp(drag.velPitch * 0.09, -0.0045, 0.0045)
      };
    }
    this.drag = null;
  }
};

CubeGame.prototype.onTouchCancel = function () {
  this.drag = null;
  this.inertia = null;
};

module.exports = CubeGame;
