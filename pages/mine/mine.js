/**
 * 方寸魔方 · 我的
 * 展示学习进度、各阶最佳成绩、练习统计，并支持清除本机记录。
 */

var progress = require('../../utils/progress');
var store = require('../../utils/store');

var TONES = { 2: 'gold', 3: 'mint', 4: 'violet' };

Page({
  data: {
    loading: true,
    error: '',
    overview: null,
    playList: [],
    groups: [],
    clearing: false
  },

  onLoad: function () {
    this._loaded = false;
  },

  onShow: function () {
    this.loadData(!this._loaded);
    this._loaded = true;
  },

  onPullDownRefresh: function () {
    this.loadData(false, function () {
      wx.stopPullDownRefresh();
    });
  },

  onShareAppMessage: function () {
    return {
      title: '方寸魔方 · 来挑战一颗 3×3 魔方，看看你的最佳用时',
      path: '/pages/index/index'
    };
  },

  loadData: function (showLoading, done) {
    var self = this;
    if (showLoading) this.setData({ loading: true, error: '' });
    progress.load().then(function (res) {
      var ov = res.data;
      var playList = ov.playList.map(function (p) {
        return {
          size: p.size,
          short: p.short,
          name: p.name,
          difficulty: p.difficulty,
          tone: TONES[p.size] || 'gold',
          count: p.count,
          restores: p.restores,
          bestText: p.bestText,
          bestStepsText: p.bestStepsText,
          hasBest: p.hasBest
        };
      });
      var groups = ov.groups.map(function (g) {
        return {
          key: g.key,
          name: g.name,
          short: g.short,
          en: g.en,
          accent: g.accent,
          soft: g.soft,
          done: g.done,
          total: g.total,
          percent: g.percent
        };
      });
      self.setData({
        loading: false,
        error: res.error || '',
        overview: ov,
        playList: playList,
        groups: groups
      });
      if (typeof done === 'function') done();
    });
  },

  retryLoad: function () {
    this.loadData(true);
  },

  goPlay: function (e) {
    var size = Number(e.currentTarget.dataset.size) || 3;
    wx.navigateTo({
      url: '/pages/play/play?size=' + size,
      fail: function () {
        wx.showToast({ title: '工坊暂时进不去，请稍后再试', icon: 'none' });
      }
    });
  },

  goLesson: function (e) {
    var id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/lesson/lesson?id=' + id });
  },

  goLearn: function () {
    wx.switchTab({ url: '/pages/learn/learn' });
  },

  handleReset: function () {
    if (this.data.clearing) return;
    var self = this;
    wx.showModal({
      title: '清除全部记录？',
      content: '会删除本机的学习进度、最佳成绩和慢放记录，且无法恢复。',
      confirmText: '清除',
      cancelText: '再想想',
      confirmColor: '#FF6B5E',
      success: function (res) {
        if (!res.confirm) return;
        self.setData({ clearing: true });
        store.resetState().then(function (result) {
          self.setData({ clearing: false });
          if (result && result.error) {
            wx.showToast({ title: result.error.message || '清除失败，请稍后重试', icon: 'none' });
            return;
          }
          wx.showToast({ title: '记录已清除', icon: 'none' });
          self.loadData(false);
        });
      }
    });
  }
});
