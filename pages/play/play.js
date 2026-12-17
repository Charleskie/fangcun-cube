var CubeGame = require('../../utils/cube-game');
var C = require('../../utils/cube');
var solver = require('../../utils/solver');
var store = require('../../utils/store');
var fmt = require('../../utils/format');

var SIZE_META = {
  2: { name: '二阶魔方', short: '2×2', title: '二阶工坊' },
  3: { name: '三阶魔方', short: '3×3', title: '三阶工坊' },
  4: { name: '四阶魔方', short: '4×4', title: '四阶工坊' }
};

var EMPTY_MODAL = {
  modalShow: false,
  modalType: 'solve',
  modalKicker: '',
  modalTitle: '',
  modalBadge: '',
  modalBadgeTone: 'plain',
  stat1Label: '',
  stat1Value: '',
  stat2Label: '',
  stat2Value: '',
  modalNote: '',
  modalPrimary: '再来一局',
  modalSecondary: '继续把玩'
};

function emptySlow() {
  return {
    slowActive: false,
    slowPaused: false,
    slowTotal: 0,
    slowDone: 0,
    slowStepNo: 0,
    slowPercent: 0,
    slowLabel: '',
    slowDesc: '',
    slowStepMode: false,
    slowWaiting: false
  };
}

Page({
  data: Object.assign({
    ready: false,
    loading: true,
    loadError: '',
    size: 3,
    sizeShort: '3×3',
    sizeName: '三阶魔方',
    sizes: [
      { size: 2, label: '二阶', short: '2×2' },
      { size: 3, label: '三阶', short: '3×3' },
      { size: 4, label: '四阶', short: '4×4' }
    ],
    phase: 'free',
    statusText: '自由练习',
    statusTone: 'idle',
    inputMode: 'turn',
    restoreMode: 'auto',
    gestureHint: '拖动色块转层 · 拖动空白处或双指旋转视角',
    timerText: '00:00.0',
    steps: 0,
    historyTokens: [],
    historyMore: 0,
    canRestore: false,
    restoreDisabled: true,
    scrambleDisabled: false
  }, emptySlow(), EMPTY_MODAL),

  onLoad: function (options) {
    var raw = options && options.size ? Number(options.size) : 3;
    var size = raw === 2 || raw === 3 || raw === 4 ? raw : 3;
    var meta = SIZE_META[size];
    this.phase = 'free';
    this.timing = false;
    this.startAt = 0;
    this.elapsedBefore = 0;
    this.userSteps = 0;
    this.watchedSteps = 0;
    this.timerText = '00:00.0';
    this.modalData = null;
    this.watchedSteps = 0;
    this.timerId = null;
    this._initing = false;
    this.game = null;
    this.canvasRect = { left: 0, top: 0 };
    this.setData({
      size: size,
      sizeShort: meta.short,
      sizeName: meta.name
    });
    wx.setNavigationBarTitle({ title: meta.title });
  },

  onReady: function () {
    this.initCanvas();
  },

  onShow: function () {
    if (this.game) {
      this.game.start();
      this.startTimerLoop();
    }
  },

  onHide: function () {
    this.stopTimerLoop();
    if (this.game) this.game.stop();
  },

  onUnload: function () {
    this.stopTimerLoop();
    if (this.game) {
      this.game.onStateChange = function () {};
      this.game.onCommit = function () {};
      this.game.onQueueIdle = function () {};
      this.game.onRestoreDone = function () {};
      this.game.stop();
      this.game = null;
    }
  },

  onShareAppMessage: function () {
    return {
      title: '方寸魔方 · 来挑战一颗 ' + this.data.sizeShort + ' 魔方',
      path: '/pages/index/index'
    };
  },

  /* ---------------- 初始化 3D 舞台 ---------------- */

  initCanvas: function () {
    if (this._initing) return;
    this._initing = true;
    this.setData({ loading: true, loadError: '', ready: false });
    var self = this;
    var tries = 0;
    var attempt = function () {
      var query = wx.createSelectorQuery().in(self);
      query.select('#cubeCanvas').fields({ node: true, size: true, rect: true }).exec(function (res) {
        var info = res && res[0];
        if (!info || !info.node || !info.width || !info.height || typeof info.node.getContext !== 'function') {
          tries += 1;
          if (tries < 8) {
            setTimeout(attempt, 80);
            return;
          }
          self._initing = false;
          self.setData({ loading: false, loadError: '3D 舞台暂时没有准备好，请点击重新加载。' });
          return;
        }
        try {
          self._bootGame(info);
        } catch (err) {
          self._initing = false;
          self.setData({
            loading: false,
            loadError: '3D 舞台初始化失败：' + (err && err.message ? err.message : '请点击重新加载')
          });
        }
      });
    };
    attempt();
  },

  retryInit: function () {
    this.initCanvas();
  },

  _bootGame: function (info) {
    if (this.game) {
      try { this.game.stop(); } catch (e) {}
      this.game = null;
    }
    var canvas = info.node;
    var ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法获取画布上下文');
    var dpr = 1;
    try {
      var win = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      dpr = (win && win.pixelRatio) || 1;
    } catch (e) { dpr = 1; }
    canvas.width = Math.round(info.width * dpr);
    canvas.height = Math.round(info.height * dpr);
    ctx.scale(dpr, dpr);

    var self = this;
    var game = new CubeGame({
      canvas: canvas,
      ctx: ctx,
      width: info.width,
      height: info.height,
      dpr: dpr,
      size: this.data.size
    });
    this.canvasRect = {
      left: typeof info.left === 'number' ? info.left : 0,
      top: typeof info.top === 'number' ? info.top : 0
    };
    game.onStateChange = function () { self.refreshUI(); };
    game.onCommit = function (move, source) { self.handleCommit(move, source); };
    game.onQueueIdle = function () { self.handleQueueIdle(); };
    game.onRestoreDone = function (result) { self.handleRestoreDone(result); };
    this.game = game;

    this.phase = 'free';
    this.timing = false;
    this.startAt = 0;
    this.elapsedBefore = 0;
    this.userSteps = 0;
    this.watchedSteps = 0;
    this.timerText = '00:00.0';
    this.modalData = null;
    game.setInputMode(this.data.inputMode);
    this._initing = false;
    this.setData({ loading: false, loadError: '', ready: true });
    game.start();
    this.startTimerLoop();
    this.refreshUI();
  },

  /* ---------------- 计时 ---------------- */

  startTimerLoop: function () {
    this.stopTimerLoop();
    var self = this;
    this.timerId = setInterval(function () { self.syncTimer(); }, 100);
  },

  stopTimerLoop: function () {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  },

  getElapsed: function () {
    if (this.timing && this.startAt) {
      return this.elapsedBefore + (Date.now() - this.startAt);
    }
    return this.elapsedBefore;
  },

  syncTimer: function () {
    if (!this.game || !this.data.ready) return;
    var text = fmt.formatTime(this.getElapsed());
    if (text !== this.timerText) {
      this.timerText = text;
      this.setData({ timerText: text });
    }
  },

  /* ---------------- UI 状态汇总 ---------------- */

  refreshUI: function (extra) {
    if (!this.game) {
      if (extra) this.setData(extra);
      return;
    }
    var snap = this.game.getSnapshot();
    var phase = this.phase;
    var restore = snap.restore;
    var sizeShort = SIZE_META[this.data.size].short;

    var statusText = '自由练习';
    var statusTone = 'idle';
    if (phase === 'scrambling') { statusText = '打乱中'; statusTone = 'busy'; }
    else if (phase === 'ready') { statusText = '已打乱 · 待开始'; statusTone = 'ready'; }
    else if (phase === 'playing') { statusText = '计时中'; statusTone = 'playing'; }
    else if (phase === 'restoring') {
      if (restore && restore.stepMode) statusText = restore.waiting ? '按步还原 · 待下一步' : '按步还原中';
      else statusText = (restore && restore.paused) ? '自动还原 · 已暂停' : '自动还原中';
      statusTone = 'slow';
    }
    else if (phase === 'modal') { statusText = '已复原'; statusTone = 'solved'; }
    else if (phase === 'free') { statusText = snap.solved ? '自由练习' : '自由练习'; statusTone = 'idle'; }

    var tokens = [];
    var history = snap.history || [];
    var tail = history.slice(-6);
    for (var i = 0; i < tail.length; i++) {
      tokens.push({ key: tail[i].label + '-' + (history.length - tail.length + i), label: tail[i].label });
    }
    var historyMore = Math.max(0, history.length - tail.length);

    var slow = emptySlow();
    if (restore) {
      slow.slowActive = true;
      slow.slowPaused = !!restore.paused;
      slow.slowTotal = restore.total;
      slow.slowDone = restore.done;
      slow.slowStepNo = Math.min(restore.total, restore.done + 1);
      slow.slowPercent = restore.total ? Math.round(restore.done / restore.total * 100) : 0;
      slow.slowLabel = restore.label || '…';
      slow.slowDesc = restore.desc || '准备下一步';
      slow.slowStepMode = !!restore.stepMode;
      slow.slowWaiting = !!restore.waiting;
    }

    var canRestore = !snap.solved && !snap.busy && phase !== 'restoring' && phase !== 'scrambling' && phase !== 'modal';
    var scrambleDisabled = phase === 'scrambling' || phase === 'restoring' || phase === 'modal';

    var gestureHint;
    if (phase === 'restoring') {
      gestureHint = (restore && restore.stepMode && restore.waiting)
        ? '观察这一步的结果，想好了再点「下一步」'
        : '慢动作观察中：留意每一步转哪一层、朝哪个方向';
    } else if (this.data.inputMode === 'view') {
      gestureHint = '单指拖动旋转视角 · 切回「转层」就能拧魔方';
    } else {
      gestureHint = '拖动色块转层 · 拖动空白处或双指旋转视角';
    }

    var modal = EMPTY_MODAL;
    if (this.modalData) {
      modal = {
        modalShow: true,
        modalType: this.modalData.type || 'solve',
        modalKicker: this.modalData.kicker || '',
        modalTitle: this.modalData.title || '',
        modalBadge: this.modalData.badge || '',
        modalBadgeTone: this.modalData.badgeTone || 'plain',
        stat1Label: this.modalData.stat1Label || '',
        stat1Value: this.modalData.stat1Value || '',
        stat2Label: this.modalData.stat2Label || '',
        stat2Value: this.modalData.stat2Value || '',
        modalNote: this.modalData.note || '',
        modalPrimary: this.modalData.primary || '再来一局',
        modalSecondary: this.modalData.secondary || '继续把玩'
      };
    }

    this.timerText = fmt.formatTime(this.getElapsed());
    var out = Object.assign({
      phase: phase,
      statusText: statusText,
      statusTone: statusTone,
      timerText: this.timerText,
      steps: this.userSteps,
      historyTokens: tokens,
      historyMore: historyMore,
      canRestore: canRestore,
      restoreDisabled: !canRestore,
      scrambleDisabled: scrambleDisabled,
      gestureHint: gestureHint
    }, slow, modal);
    if (extra) Object.assign(out, extra);
    // 弹层展示期间隐藏 3D 舞台，避免 canvas 盖住结算弹窗
    this.game.setHidden(!!this.modalData);
    this.setData(out);
  },

  /* ---------------- 视图模式 / 尺寸 ---------------- */

  handleInputMode: function (e) {
    var mode = e.currentTarget.dataset.mode === 'view' ? 'view' : 'turn';
    if (mode === this.data.inputMode) return;
    if (this.phase === 'restoring' || this.phase === 'modal') return;
    this.setData({ inputMode: mode });
    if (this.game) this.game.setInputMode(mode);
    this.refreshUI();
  },

  handleResetView: function () {
    if (!this.game || this.phase === 'modal') return;
    this.game.resetView(false);
  },

  handleSelectSize: function (e) {
    var size = Number(e.currentTarget.dataset.size);
    if (!this.game || size === this.data.size) return;
    if (this.phase === 'scrambling' || this.phase === 'restoring' || this.phase === 'modal') return;
    var self = this;
    var go = function () { self.applySize(size); };
    if (this.phase === 'playing' && this.userSteps > 0) {
      wx.showModal({
        title: '切换魔方？',
        content: '当前这一局不会计入最佳成绩。',
        confirmText: '切换',
        cancelText: '继续这局',
        confirmColor: '#FF9A4A',
        success: function (res) { if (res.confirm) go(); }
      });
    } else {
      go();
    }
  },

  applySize: function (size) {
    var meta = SIZE_META[size];
    if (!meta || !this.game) return;
    this.modalData = null;
    this.game.setLocked(false);
    this.phase = 'free';
    this.timing = false;
    this.startAt = 0;
    this.elapsedBefore = 0;
    this.userSteps = 0;
    this.watchedSteps = 0;
    this.timerText = '00:00.0';
    this.setData({
      size: size,
      sizeShort: meta.short,
      sizeName: meta.name,
      timerText: '00:00.0'
    });
    this.game.setSize(size);
    wx.setNavigationBarTitle({ title: meta.title });
    this.refreshUI();
  },

  /* ---------------- 打乱 ---------------- */

  handleScramble: function () {
    if (!this.game) return;
    if (this.phase === 'scrambling' || this.phase === 'restoring' || this.phase === 'modal') return;
    var self = this;
    if (this.phase === 'playing' && this.userSteps > 0) {
      wx.showModal({
        title: '重新打乱？',
        content: '当前这一局不会计入最佳成绩。',
        confirmText: '重新开始',
        cancelText: '继续这局',
        confirmColor: '#FF9A4A',
        success: function (res) { if (res.confirm) self.doScramble(); }
      });
    } else {
      this.doScramble();
    }
  },

  doScramble: function () {
    if (!this.game) return;
    this.modalData = null;
    this.game.setLocked(false);
    this.phase = 'scrambling';
    this.timing = false;
    this.startAt = 0;
    this.elapsedBefore = 0;
    this.userSteps = 0;
    this.watchedSteps = 0;
    this.timerText = '00:00.0';
    this.game.resetCube();
    this.game.resetView(false);
    var count = this.data.size === 2 ? 9 : this.data.size === 3 ? 18 : 22;
    var moves = C.generateScramble(this.data.size, count);
    this.game.enqueueMoves(moves, 'scramble', 110);
    this.refreshUI({ timerText: '00:00.0' });
  },

  handleQueueIdle: function () {
    if (this.phase === 'scrambling') {
      this.phase = 'ready';
      this.refreshUI();
    }
  },

  /* ---------------- 自动还原：从当前状态算步骤，逐步播放 ---------------- */

  /**
   * 计算当前状态的还原步骤（不依赖转动历史）：
   * - 二阶 / 三阶：求解器直接读当前块位与朝向，推演出逐步还原的转层序列；
   * - 四阶：状态空间过大，暂用「从当前状态倒推的转层路径逆序」作为逐步还原步骤；
   *   （二者失败时都回退到转动记录的逆序，同样一步一步播放，不会一键重置）
   */
  solveCurrent: function () {
    var size = this.data.size;
    if (size === 2 || size === 3) {
      var res = solver.solve(this.game.getCubeState(), size);
      if (res && res.ok && res.moves && res.moves.length) return res.moves;
    }
    var inv = C.invertMoves(this.game.getHistory());
    return inv.length ? inv : null;
  },

  handleRestore: function (e) {
    if (!this.game) return;
    if (this.phase === 'restoring' || this.phase === 'scrambling' || this.phase === 'modal') return;
    if (this.game.isBusy()) return;
    if (this.game.isSolved()) {
      wx.showToast({ title: '已经是复原状态，先打乱试试', icon: 'none' });
      return;
    }
    var moves = this.solveCurrent();
    if (!moves || !moves.length) {
      wx.showToast({ title: '当前状态暂时算不出还原步骤', icon: 'none' });
      return;
    }
    if (this.timing) {
      this.elapsedBefore = this.getElapsed();
      this.timing = false;
      this.startAt = 0;
    }
    var mode = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.mode : '';
    var stepMode = mode === 'step';
    this.restoreMode = stepMode ? 'step' : 'auto';
    this.phase = 'restoring';
    this.watchedSteps = 0;
    var started = this.game.startRestore(moves, { slow: true, step: stepMode });
    if (!started) {
      this.phase = 'free';
      return;
    }
    this.refreshUI({ restoreMode: this.restoreMode });
  },

  handleStepNext: function () {
    if (!this.game || this.phase !== 'restoring') return;
    this.game.stepRestore();
    this.refreshUI();
  },

  handleRestoreMode: function (e) {
    if (!this.game || this.phase !== 'restoring') return;
    var step = !!(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.mode === 'step');
    this.game.setRestoreMode(step);
    this.restoreMode = step ? 'step' : 'auto';
    this.refreshUI({ restoreMode: this.restoreMode });
  },

  handleTogglePause: function () {
    if (!this.game || this.phase !== 'restoring') return;
    this.game.togglePause();
    this.refreshUI();
  },

  handleSkipRestore: function () {
    if (!this.game || this.phase !== 'restoring') return;
    this.game.skipRestore();
  },

  handleRestoreDone: function (result) {
    this.timing = false;
    this.startAt = 0;
    var total = result.total;
    var watched = Math.min(this.watchedSteps, total);
    var self = this;
    store.recordSession({
      size: this.data.size,
      mode: 'restore',
      elapsedMs: this.elapsedBefore,
      steps: total,
      slowSteps: watched,
      timed: false
    }).then(function (res) {
      if (res && res.error) wx.showToast({ title: '记录未保存', icon: 'none' });
    });
    this.phase = 'modal';
    this.modalData = {
      type: 'restore',
      kicker: 'SLOW MOTION COMPLETE',
      title: '自动还原完成',
      badge: result.skipped ? '已快进播放' : (result.stepped ? '按步观察完成' : '完整慢放'),
      badgeTone: result.skipped ? 'plain' : 'teal',
      stat1Label: '还原步数',
      stat1Value: total + ' 步',
      stat2Label: '慢放观看',
      stat2Value: watched + ' / ' + total + ' 步',
      note: result.skipped
        ? '剩余步骤已加速播放完。下次试试按步还原，自己控制节奏观察每一步。'
        : result.stepped
          ? '每一步都是你自己点出来的。再看一遍，试着在点「下一步」之前先预测会转哪一层。'
          : '每一步都是根据当前状态现算出来的。再看一遍，试着在暂停时预测下一步。',
      primary: '再来一局',
      secondary: '继续把玩'
    };
    if (this.game) this.game.setLocked(true);
    this.refreshUI();
  },

  /* ---------------- 用户手动转动提交 ---------------- */

  handleCommit: function (move, source) {
    if (!this.game) return;
    if (source === 'restore') {
      this.watchedSteps += 1;
      return;
    }
    if (source !== 'user') return;
    if (this.phase === 'restoring' || this.phase === 'modal' || this.phase === 'scrambling') return;

    this.userSteps += 1;
    if (this.phase === 'ready') {
      this.phase = 'playing';
      this.timing = true;
      this.startAt = Date.now();
      this.elapsedBefore = 0;
    }

    if (this.game.isSolved()) {
      var elapsed = this.getElapsed();
      var wasTimed = this.phase === 'playing';
      var steps = this.userSteps;
      if (this.timing) {
        this.elapsedBefore = elapsed;
        this.timing = false;
        this.startAt = 0;
      }
      this.game.clearHistory();
      if (wasTimed) {
        this.phase = 'modal';
        this.game.setLocked(true);
        this.showSolveModal(elapsed, steps);
      } else {
        this.phase = 'free';
        this.userSteps = 0;
        this.elapsedBefore = 0;
        this.timing = false;
        store.recordSession({
          size: this.data.size,
          mode: 'solve',
          elapsedMs: 0,
          steps: steps,
          timed: false
        }).then(function (res) {
          if (res && res.error) wx.showToast({ title: '记录未保存', icon: 'none' });
        });
        wx.showToast({ title: '复原啦，漂亮！', icon: 'none', duration: 1400 });
        this.refreshUI();
      }
      return;
    }
    this.refreshUI();
  },

  showSolveModal: function (elapsed, steps) {
    var self = this;
    var size = this.data.size;
    var sizeShort = SIZE_META[size].short;
    var base = {
      type: 'solve',
      kicker: 'CUBE SOLVED',
      title: '复原成功',
      badge: '已完成本局',
      badgeTone: 'plain',
      stat1Label: '用时',
      stat1Value: fmt.formatTime(elapsed),
      stat2Label: '步数',
      stat2Value: steps + ' 步',
      note: '本局已记录。点「自动还原」可以再看清每一步。',
      primary: '再来一局',
      secondary: '继续把玩'
    };
    this.modalData = base;
    this.refreshUI();
    store.recordSession({
      size: size,
      mode: 'solve',
      elapsedMs: elapsed,
      steps: steps,
      timed: true
    }).then(function (res) {
      if (!res || res.error) {
        wx.showToast({ title: '成绩未保存', icon: 'none' });
        return;
      }
      var play = res.data.plays[String(size)];
      var isBest = !!(play && play.bestMs === elapsed);
      if (isBest && self.modalData && self.modalData.type === 'solve' && self.phase === 'modal') {
        self.modalData = Object.assign({}, base, {
          badge: '新的最佳成绩',
          badgeTone: 'gold',
          note: '刷新了' + sizeShort + '的最佳用时，节奏很稳。慢放复盘一下，下次会更快。'
        });
        self.refreshUI();
      }
    });
  },

  /* ---------------- 结果弹层 ---------------- */

  handleModalPrimary: function () {
    if (!this.modalData || !this.game) return;
    this.modalData = null;
    this.game.setLocked(false);
    this.doScramble();
  },

  handleModalSecondary: function () {
    if (!this.modalData || !this.game) return;
    this.modalData = null;
    this.phase = 'free';
    this.timing = false;
    this.startAt = 0;
    this.elapsedBefore = 0;
    this.userSteps = 0;
    this.watchedSteps = 0;
    this.timerText = '00:00.0';
    this.game.setLocked(false);
    this.refreshUI();
  },

  /* ---------------- 画布触摸 ---------------- */

  _extractPoints: function (e) {
    var list = (e && e.touches) ? e.touches : [];
    var points = [];
    var rect = this.canvasRect || { left: 0, top: 0 };
    for (var i = 0; i < list.length && i < 2; i++) {
      var t = list[i];
      if (typeof t.x === 'number' && typeof t.y === 'number' && isFinite(t.x) && isFinite(t.y)) {
        points.push({ x: t.x, y: t.y });
      } else if (typeof t.clientX === 'number' && typeof t.clientY === 'number') {
        points.push({ x: t.clientX - rect.left, y: t.clientY - rect.top });
      }
    }
    return points;
  },

  onCanvasTouchStart: function (e) {
    if (!this.game || !this.data.ready) return;
    // 还原期间（含按步观察）允许触摸：引擎会只处理视角旋转、忽略转层，方便边看边转视角
    if (this.phase === 'modal' || this.phase === 'scrambling') return;
    this.game.onTouchStart(this._extractPoints(e));
  },

  onCanvasTouchMove: function (e) {
    if (!this.game || !this.data.ready) return;
    this.game.onTouchMove(this._extractPoints(e));
  },

  onCanvasTouchEnd: function (e) {
    if (!this.game || !this.data.ready) return;
    this.game.onTouchEnd(this._extractPoints(e));
  },

  onCanvasTouchCancel: function (e) {
    if (!this.game) return;
    this.game.onTouchCancel(this._extractPoints(e));
  },

  noop: function () {}
});
