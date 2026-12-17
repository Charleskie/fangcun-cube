/**
 * 方寸魔方 · 教学列表
 * 按 二阶 / 三阶 / 四阶 / 手法与复盘 分组展示全部课程，并同步学习进度。
 */

var progress = require('../../utils/progress');

Page({
  data: {
    loading: true,
    error: '',
    overview: null,
    filters: [],
    activeGroup: 'all',
    list: []
  },

  onLoad: function () {
    this._overview = null;
    this._loaded = false;
    this.loadData(true);
  },

  onShow: function () {
    if (this._loaded) this.loadData(false);
  },

  onPullDownRefresh: function () {
    this.loadData(false, function () {
      wx.stopPullDownRefresh();
    });
  },

  onShareAppMessage: function () {
    return {
      title: '方寸魔方 · 复原方法教学指引，二阶到四阶一册看懂',
      path: '/pages/learn/learn'
    };
  },

  loadData: function (showLoading, done) {
    var self = this;
    if (showLoading) this.setData({ loading: true, error: '' });
    progress.load().then(function (res) {
      var ov = res.data;
      self._overview = ov;
      self._loaded = true;
      var filters = [{
        key: 'all',
        label: '全部',
        count: ov.totalLessons,
        accent: '#ffb454',
        soft: 'rgba(255,180,84,0.16)'
      }];
      ov.groups.forEach(function (g) {
        filters.push({
          key: g.key,
          label: g.short,
          count: g.total,
          accent: g.accent,
          soft: g.soft
        });
      });
      self.setData({
        loading: false,
        error: res.error || '',
        overview: ov,
        filters: filters
      });
      self.applyFilter(self.data.activeGroup);
      if (typeof done === 'function') done();
    });
  },

  retryLoad: function () {
    this.loadData(true);
  },

  applyFilter: function (key) {
    var ov = this._overview;
    if (!ov) return;
    var valid = key === 'all';
    ov.groups.forEach(function (g) { if (g.key === key) valid = true; });
    if (!valid) key = 'all';

    var list = [];
    ov.groups.forEach(function (g) {
      if (key !== 'all' && g.key !== key) return;
      g.items.forEach(function (it) {
        list.push({
          id: it.id,
          code: it.code,
          order: it.order,
          level: it.level,
          duration: it.duration,
          title: it.title,
          subtitle: it.subtitle,
          summary: it.summary,
          done: it.done,
          accent: g.accent,
          soft: g.soft,
          groupShort: g.short,
          groupName: g.name
        });
      });
    });
    this.setData({ activeGroup: key, list: list });
  },

  handleFilter: function (e) {
    this.applyFilter(e.currentTarget.dataset.key);
  },

  goLesson: function (e) {
    var id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({
      url: '/pages/lesson/lesson?id=' + id,
      fail: function () {
        wx.showToast({ title: '课程暂时打不开，请稍后再试', icon: 'none' });
      }
    });
  },

  goContinue: function () {
    var ov = this._overview;
    if (!ov) return;
    if (ov.nextLesson) {
      wx.navigateTo({ url: '/pages/lesson/lesson?id=' + ov.nextLesson.id });
      return;
    }
    var last = ov.lastLesson;
    var size = last && last.group === '2x2' ? 2 : last && last.group === '4x4' ? 4 : 3;
    wx.navigateTo({ url: '/pages/play/play?size=' + size });
  },

  goPlay: function (e) {
    var size = Number(e.currentTarget.dataset.size) || 3;
    wx.navigateTo({ url: '/pages/play/play?size=' + size });
  }
});
