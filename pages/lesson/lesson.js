/**
 * 方寸魔方 · 课程详情
 * 展示单节课的步骤、公式、顶面图样、口诀与常见坑，并可标记已学、跳转下一课或去工坊练习。
 */

var lessons = require('../../utils/lessons');
var progress = require('../../utils/progress');
var store = require('../../utils/store');

var CELL_COLORS = {
  y: '#FFD23F',
  w: '#F8F4E8',
  d: 'rgba(255, 255, 255, 0.12)'
};

function preparePattern(pattern) {
  var cols = pattern.cols || 3;
  var cells = (pattern.cells || []).map(function (code, i) {
    return {
      k: i,
      color: CELL_COLORS[code] || CELL_COLORS.d
    };
  });
  var rows = [];
  for (var i = 0; i * cols < cells.length; i++) {
    rows.push({
      k: i,
      w: Number((100 / cols).toFixed(3)),
      cells: cells.slice(i * cols, (i + 1) * cols)
    });
  }
  return {
    label: pattern.label || '顶面图样',
    note: pattern.note || '',
    cols: cols,
    sizeClass: cols === 2 ? 'is-2' : cols === 3 ? 'is-3' : 'is-4',
    rows: rows
  };
}

function prepareFormula(f, alt) {
  if (!f) return null;
  return {
    name: f.name || (alt ? '备用公式' : '公式'),
    expr: f.expr || '',
    note: f.note || '',
    alt: !!alt
  };
}

function prepareSteps(steps) {
  return (steps || []).map(function (step, index) {
    return {
      k: 'step-' + index,
      no: index < 9 ? '0' + (index + 1) : '' + (index + 1),
      title: step.title || '',
      body: step.body || [],
      tip: step.tip || '',
      formula: prepareFormula(step.formula, false),
      formulaSecondary: prepareFormula(step.formulaSecondary, true),
      patterns: (step.patterns || []).map(preparePattern)
    };
  });
}

function prepareLesson(lesson) {
  return {
    id: lesson.id,
    code: lesson.code,
    order: lesson.order,
    group: lesson.group,
    groupName: lesson.groupName,
    groupShort: lesson.groupShort,
    level: lesson.level,
    duration: lesson.duration,
    size: lesson.size,
    title: lesson.title,
    subtitle: lesson.subtitle,
    summary: lesson.summary,
    goal: lesson.goal,
    accent: lesson.accent,
    soft: lesson.soft,
    recap: lesson.recap || [],
    pitfalls: lesson.pitfalls || []
  };
}

Page({
  data: {
    notFound: false,
    loading: true,
    error: '',
    lesson: null,
    steps: [],
    done: false,
    overview: null,
    prev: null,
    next: null
  },

  onLoad: function (options) {
    this.lessonId = '';
    this._saving = false;
    var id = options && options.id ? String(options.id) : '';
    var raw = lessons.getLesson(id);
    if (!raw) {
      this.setData({ loading: false, notFound: true });
      return;
    }
    this.lessonId = raw.id;
    this.rawLesson = raw;
    this.setData({
      loading: false,
      notFound: false,
      lesson: prepareLesson(raw),
      steps: prepareSteps(raw.steps)
    });
    wx.setNavigationBarTitle({ title: raw.groupShort + ' · 第 ' + raw.order + ' 课' });

    var self = this;
    store.touchLesson(raw.id).then(function () {
      self.refresh();
    });
  },

  onShow: function () {
    if (this.lessonId) this.refresh();
  },

  onShareAppMessage: function () {
    var raw = this.rawLesson;
    if (!raw) {
      return { title: '方寸魔方 · 复原方法教学指引', path: '/pages/learn/learn' };
    }
    return {
      title: '方寸魔方 · ' + raw.title + '（' + raw.groupShort + '）',
      path: '/pages/lesson/lesson?id=' + raw.id
    };
  },

  refresh: function () {
    var self = this;
    if (!this.lessonId) return;
    progress.load().then(function (res) {
      var ov = res.data;
      var done = ov.completedIds.indexOf(self.lessonId) >= 0;
      var nextRaw = self.rawLesson.groupNextId ? lessons.getLesson(self.rawLesson.groupNextId) : null;
      var prevRaw = self.rawLesson.groupPrevId ? lessons.getLesson(self.rawLesson.groupPrevId) : null;
      self.setData({
        error: res.error || '',
        done: done,
        overview: {
          totalLessons: ov.totalLessons,
          doneLessons: ov.doneLessons,
          percent: ov.percent
        },
        prev: prevRaw ? { id: prevRaw.id, code: prevRaw.code, title: prevRaw.title } : null,
        next: nextRaw ? { id: nextRaw.id, code: nextRaw.code, title: nextRaw.title, subtitle: nextRaw.subtitle } : null
      });
    });
  },

  toggleDone: function () {
    if (!this.lessonId || this._saving) return;
    var self = this;
    var target = !this.data.done;
    this._saving = true;
    store.setLessonCompleted(this.lessonId, target).then(function (res) {
      self._saving = false;
      if (!res || res.error) {
        wx.showToast({ title: (res && res.error && res.error.message) || '保存失败，请稍后重试', icon: 'none' });
        return;
      }
      wx.showToast({ title: target ? '已标记为学完' : '已取消完成标记', icon: 'none' });
      self.refresh();
    });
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

  goNext: function () {
    var next = this.data.next;
    if (next) {
      wx.redirectTo({ url: '/pages/lesson/lesson?id=' + next.id });
      return;
    }
    wx.switchTab({ url: '/pages/learn/learn' });
  },

  goPrev: function () {
    var prev = this.data.prev;
    if (prev) wx.redirectTo({ url: '/pages/lesson/lesson?id=' + prev.id });
  },

  goLearn: function () {
    wx.switchTab({ url: '/pages/learn/learn' });
  },

  goPlay: function () {
    var lesson = this.data.lesson;
    if (!lesson) return;
    wx.navigateTo({
      url: '/pages/play/play?size=' + lesson.size,
      fail: function () {
        wx.showToast({ title: '工坊暂时进不去，请稍后再试', icon: 'none' });
      }
    });
  }
});
