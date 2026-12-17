/**
 * 方寸魔方 · 首页
 * 3D 魔方舞台预览（可拖动旋转视角）+ 魔方入口 + 继续学习 + 公式速查
 */

var CubeGame = require('../../utils/cube-game');
var C = require('../../utils/cube');
var progress = require('../../utils/progress');

var FORMULAS = [
  { name: '右手公式', expr: "R U R' U'", note: '底层角块 · 手法基石', tone: 'gold' },
  { name: '左手公式', expr: "L' U' L U", note: '镜像左手 · 左右开弓', tone: 'mint' },
  { name: '小鱼公式', expr: "R U R' U R U2 R'", note: '顶面全黄 · 鱼头朝左前', tone: 'violet' },
  { name: '顶层十字', expr: "F R U R' U' F'", note: '小拐弯 / 一字 / 点 → 十字', tone: 'coral' },
  { name: '三棱换 · 方向一', expr: "R U' R U R U R U' R' U' R2", note: '归位的棱放在后面', tone: 'gold' },
  { name: '三棱换 · 方向二', expr: "R2 U R U R' U' R' U' R' U R'", note: '方向一的逆循环', tone: 'mint' }
];

/* 卡片上的小顶面图样（模拟打乱后的顶面） */
var FACE_COLORS = {
  2: ['#2F7BFF', '#F0443E', '#FFD23F', '#FF8A2B'],
  3: ['#F8F4E8', '#F0443E', '#FFD23F', '#FF8A2B', '#1FB56B', '#2F7BFF', '#F0443E', '#F8F4E8', '#FFD23F'],
  4: [
    '#FFD23F', '#2F7BFF', '#F8F4E8', '#F0443E',
    '#FF8A2B', '#1FB56B', '#FFD23F', '#F8F4E8',
    '#F0443E', '#FF8A2B', '#2F7BFF', '#1FB56B',
    '#F8F4E8', '#FFD23F', '#F0443E', '#2F7BFF'
  ]
};

function buildFace(size) {
  var colors = FACE_COLORS[size] || FACE_COLORS[3];
  var w = Number((100 / size).toFixed(3));
  var h = Math.round(128 / size);
  return colors.map(function (color, i) {
    return { k: i, color: color, w: w, h: h };
  });
}

function buildBaseSizes() {
  return [
    { size: 2, short: '2×2', name: '二阶魔方', difficulty: '入门', tone: 'gold', tip: '8 个角块，练空间感', cells: buildFace(2) },
    { size: 3, short: '3×3', name: '三阶魔方', difficulty: '经典', tone: 'mint', tip: '七步层先法', cells: buildFace(3) },
    { size: 4, short: '4×4', name: '四阶魔方', difficulty: '进阶', tone: 'violet', tip: '降阶 + 两个特例', cells: buildFace(4) }
  ];
}

Page({
  data: {
    heroReady: false,
    loading: true,
    error: '',
    overview: null,
    sizes: [],
    formulas: FORMULAS
  },

  onLoad: function () {
    this.baseSizes = buildBaseSizes();
    this.hero = null;
    this.heroRect = { left: 0, top: 0 };
    this.heroTick = null;
    this.heroMoveTimer = null;
    this._heroIniting = false;
    this.setData({ sizes: this.baseSizes });
  },

  onReady: function () {
    this.initHero();
  },

  onShow: function () {
    this.loadOverview(!this.data.overview);
    if (this.hero) this.startHero();
  },

  onHide: function () {
    this.stopHero();
  },

  onUnload: function () {
    this.destroyHero();
  },

  onShareAppMessage: function () {
    return {
      title: '方寸魔方 · 掌上 3D 魔方工坊，转一转看清每一步',
      path: '/pages/index/index'
    };
  },

  /* ---------------- 学习进度与成绩 ---------------- */

  loadOverview: function (showLoading) {
    var self = this;
    if (showLoading) this.setData({ loading: true, error: '' });
    progress.load().then(function (res) {
      var ov = res.data;
      var sizes = self.baseSizes.map(function (s) {
        var p = ov.plays[String(s.size)];
        return {
          size: s.size,
          short: s.short,
          name: s.name,
          difficulty: s.difficulty,
          tone: s.tone,
          tip: s.tip,
          cells: s.cells,
          bestText: p.bestText,
          hasBest: p.hasBest
        };
      });
      self.setData({
        loading: false,
        error: res.error || '',
        overview: ov,
        sizes: sizes
      });
    });
  },

  retryLoad: function () {
    this.loadOverview(true);
  },

  /* ---------------- 页面跳转 ---------------- */

  goPlay: function (e) {
    var size = Number(e.currentTarget.dataset.size) || 3;
    if (size !== 2 && size !== 3 && size !== 4) size = 3;
    wx.navigateTo({
      url: '/pages/play/play?size=' + size,
      fail: function () {
        wx.showToast({ title: '工坊暂时进不去，请稍后再试', icon: 'none' });
      }
    });
  },

  goLearn: function () {
    wx.switchTab({ url: '/pages/learn/learn' });
  },

  goLesson: function (e) {
    var id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
    if (!id) {
      id = (this.data.overview && this.data.overview.lastLesson && this.data.overview.lastLesson.id) || '';
    }
    if (!id) {
      this.goLearn();
      return;
    }
    wx.navigateTo({ url: '/pages/lesson/lesson?id=' + id });
  },

  copyFormula: function (e) {
    var expr = e.currentTarget.dataset.expr;
    if (!expr) return;
    wx.setClipboardData({
      data: expr,
      success: function () {
        wx.showToast({ title: '公式已复制', icon: 'none' });
      }
    });
  },

  /* ---------------- 首页 3D 舞台 ---------------- */

  initHero: function () {
    if (this._heroIniting || this.hero) return;
    this._heroIniting = true;
    var self = this;
    var tries = 0;
    var attempt = function () {
      var query = wx.createSelectorQuery().in(self);
      query.select('#heroCube').fields({ node: true, size: true, rect: true }).exec(function (res) {
        var info = res && res[0];
        if (!info || !info.node || !info.width || !info.height || typeof info.node.getContext !== 'function') {
          tries += 1;
          if (tries < 8) {
            setTimeout(attempt, 90);
            return;
          }
          self._heroIniting = false;
          self.setData({ heroReady: false });
          return;
        }
        try {
          self._bootHero(info);
        } catch (err) {
          self._heroIniting = false;
          self.setData({ heroReady: false });
        }
      });
    };
    attempt();
  },

  _bootHero: function (info) {
    if (this.hero) return;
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

    var game = new CubeGame({
      canvas: canvas,
      ctx: ctx,
      width: info.width,
      height: info.height,
      dpr: dpr,
      size: 3
    });
    game.setInputMode('view');
    game.yaw = -0.62;
    game.pitch = 0.4;
    this.hero = game;
    this.heroRect = {
      left: typeof info.left === 'number' ? info.left : 0,
      top: typeof info.top === 'number' ? info.top : 0
    };
    this._heroIniting = false;
    this.setData({ heroReady: true });
    this.startHero();
  },

  startHero: function () {
    var self = this;
    if (!this.hero) return;
    this.stopHeroLoop();
    this.hero.start();
    this.heroTick = setInterval(function () {
      var g = self.hero;
      if (!g || g.drag || g.camTween) return;
      g.yaw += 0.0038;
      g.pitch += (0.42 - g.pitch) * 0.02;
    }, 60);
    this.heroMoveTimer = setInterval(function () {
      var g = self.hero;
      if (!g || !self.data.heroReady) return;
      if (g.drag || g.isBusy() || g.camTween) return;
      if (g.getHistory().length > 60) g.resetCube();
      g.enqueueMoves(C.generateScramble(3, 1), 'demo', 1000);
    }, 2800);
  },

  stopHeroLoop: function () {
    if (this.heroTick) {
      clearInterval(this.heroTick);
      this.heroTick = null;
    }
    if (this.heroMoveTimer) {
      clearInterval(this.heroMoveTimer);
      this.heroMoveTimer = null;
    }
  },

  stopHero: function () {
    this.stopHeroLoop();
    if (this.hero) this.hero.stop();
  },

  destroyHero: function () {
    this.stopHeroLoop();
    if (this.hero) {
      this.hero.onStateChange = function () {};
      this.hero.onCommit = function () {};
      this.hero.stop();
      this.hero = null;
    }
  },

  /* ---------------- 舞台触摸 ---------------- */

  _extractPoints: function (e) {
    var list = (e && e.touches) ? e.touches : [];
    var points = [];
    var rect = this.heroRect || { left: 0, top: 0 };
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

  onHeroTouchStart: function (e) {
    if (!this.hero) return;
    this.hero.onTouchStart(this._extractPoints(e));
  },

  onHeroTouchMove: function (e) {
    if (!this.hero) return;
    this.hero.onTouchMove(this._extractPoints(e));
  },

  onHeroTouchEnd: function (e) {
    if (!this.hero) return;
    this.hero.onTouchEnd(this._extractPoints(e));
  },

  onHeroTouchCancel: function (e) {
    if (!this.hero) return;
    this.hero.onTouchCancel(this._extractPoints(e));
  }
});
