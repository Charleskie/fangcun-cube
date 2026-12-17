/**
 * 方寸魔方 · 学习与成绩概览
 * 把 store 的原始记录与 lessons 的课程数据拼成页面可直接渲染的视图模型。
 */

var lessons = require('./lessons');
var store = require('./store');
var fmt = require('./format');

function ratio(done, total) {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

function decorateLesson(lesson, doneMap) {
  if (!lesson) return null;
  return {
    id: lesson.id,
    group: lesson.group,
    groupName: lesson.groupName,
    groupShort: lesson.groupShort,
    code: lesson.code,
    order: lesson.order,
    level: lesson.level,
    duration: lesson.duration,
    title: lesson.title,
    subtitle: lesson.subtitle,
    summary: lesson.summary,
    accent: lesson.accent,
    soft: lesson.soft,
    done: !!(doneMap && doneMap[lesson.id])
  };
}

function playView(state, size) {
  var raw = (state && state.plays && state.plays[String(size)]) || {};
  var bestMs = Number(raw.bestMs) || 0;
  var bestSteps = Number(raw.bestSteps) || 0;
  return {
    size: size,
    short: fmt.sizeLabel(size),
    name: fmt.sizeFullName(size),
    difficulty: fmt.difficultyLabel(size),
    count: Number(raw.count) || 0,
    restores: Number(raw.restores) || 0,
    bestMs: bestMs,
    bestSteps: bestSteps,
    hasBest: bestMs > 0,
    bestText: bestMs > 0 ? fmt.formatTime(bestMs) : '--:--.-',
    bestStepsText: bestSteps > 0 ? bestSteps + ' 步' : '暂无'
  };
}

/** 根据 store 状态生成页面总览 */
function build(state) {
  var s = state || store.createDefaultState();
  var doneMap = s.lessons || {};

  var groups = lessons.groups.map(function (g) {
    var items = lessons.getLessonsByGroup(g.key).map(function (l) {
      return decorateLesson(l, doneMap);
    });
    var doneCount = 0;
    items.forEach(function (it) { if (it.done) doneCount += 1; });
    return {
      key: g.key,
      short: g.short,
      name: g.name,
      en: g.en,
      tagline: g.tagline,
      accent: g.accent,
      soft: g.soft,
      items: items,
      total: items.length,
      done: doneCount,
      percent: ratio(doneCount, items.length)
    };
  });

  var completed = lessons.lessons.filter(function (l) { return !!doneMap[l.id]; });
  var nextRaw = null;
  for (var i = 0; i < lessons.lessons.length; i++) {
    if (!doneMap[lessons.lessons[i].id]) {
      nextRaw = lessons.lessons[i];
      break;
    }
  }

  var lastRaw = s.lastLessonId ? lessons.getLesson(s.lastLessonId) : null;
  if (!lastRaw) {
    lastRaw = completed.length ? completed[completed.length - 1] : lessons.lessons[0];
  }

  var playList = [playView(s, 2), playView(s, 3), playView(s, 4)];
  var plays = {};
  var totalSessions = 0;
  var totalRestores = 0;
  playList.forEach(function (p) {
    plays[String(p.size)] = p;
    totalSessions += p.count;
    totalRestores += p.restores;
  });

  return {
    totalLessons: lessons.total,
    doneLessons: completed.length,
    percent: ratio(completed.length, lessons.total),
    completedIds: Object.keys(doneMap),
    groups: groups,
    lastLesson: decorateLesson(lastRaw, doneMap),
    nextLesson: decorateLesson(nextRaw, doneMap),
    plays: plays,
    playList: playList,
    totalSessions: totalSessions,
    totalRestores: totalRestores,
    totalSlowSteps: Number(s.totalSlowSteps) || 0
  };
}

/** 读取本地记录并生成总览；失败时给出可展示的错误信息，不抛出异常 */
function load() {
  return store.getState().then(function (res) {
    if (!res || res.error) {
      return {
        data: build(store.createDefaultState()),
        error: (res && res.error && res.error.message) || '读取本地记录失败'
      };
    }
    return { data: build(res.data), error: null };
  });
}

module.exports = {
  build: build,
  load: load,
  playView: playView
};
