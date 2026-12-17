/**
 * 方寸魔方 · 本地数据层
 *
 * 说明：开通云服务时确认弹窗被关闭，平台返回 useLocalImplementation，
 * 因此当前版本把学习进度与成绩保存在微信本机存储中（不涉及登录与上传）。
 * 页面只通过这里的方法读写数据；后续如启用云服务，只需替换本文件的实现。
 */

var STORAGE_KEY = 'fangcun_cube_state_v1';
var SIZES = [2, 3, 4];

function createEmptyPlay() {
  return { count: 0, bestMs: 0, bestSteps: 0, restores: 0 };
}

function createDefaultState() {
  return {
    version: 1,
    lessons: {},
    lastLessonId: '',
    plays: {
      '2': createEmptyPlay(),
      '3': createEmptyPlay(),
      '4': createEmptyPlay()
    },
    totalSlowSteps: 0,
    updatedAt: 0
  };
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function mergeState(raw) {
  var base = createDefaultState();
  if (!raw || typeof raw !== 'object') return base;
  if (raw.lessons && typeof raw.lessons === 'object') base.lessons = raw.lessons;
  if (typeof raw.lastLessonId === 'string') base.lastLessonId = raw.lastLessonId;
  if (raw.plays && typeof raw.plays === 'object') {
    SIZES.forEach(function (size) {
      var p = raw.plays[String(size)];
      if (p && typeof p === 'object') {
        base.plays[String(size)] = {
          count: Number(p.count) || 0,
          bestMs: Number(p.bestMs) || 0,
          bestSteps: Number(p.bestSteps) || 0,
          restores: Number(p.restores) || 0
        };
      }
    });
  }
  base.totalSlowSteps = Number(raw.totalSlowSteps) || 0;
  base.updatedAt = Number(raw.updatedAt) || 0;
  return base;
}

function readRaw() {
  return wx.getStorageSync(STORAGE_KEY);
}

function writeRaw(state) {
  state.updatedAt = Date.now();
  wx.setStorageSync(STORAGE_KEY, state);
}

function fail(message) {
  return { data: null, error: { code: 'STORAGE_ERROR', message: message || '记录读写失败，请稍后重试' } };
}

function getState() {
  try {
    var raw = readRaw();
    var state = mergeState(raw);
    return Promise.resolve({ data: state, error: null });
  } catch (e) {
    return Promise.resolve(fail('读取本地记录失败，请稍后重试'));
  }
}

function saveState(mutator) {
  try {
    var raw = readRaw();
    var state = mergeState(raw);
    mutator(state);
    writeRaw(state);
    return Promise.resolve({ data: clone(state), error: null });
  } catch (e) {
    return Promise.resolve(fail('保存本地记录失败，请稍后重试'));
  }
}

/** 标记课程已完成；completed 传 false 可取消完成。 */
function setLessonCompleted(lessonId, completed) {
  if (!lessonId) return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '课程不存在' } });
  return saveState(function (state) {
    if (completed === false) {
      delete state.lessons[lessonId];
    } else {
      state.lessons[lessonId] = { completedAt: Date.now() };
    }
    state.lastLessonId = lessonId;
  });
}

function touchLesson(lessonId) {
  if (!lessonId) return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '课程不存在' } });
  return saveState(function (state) {
    state.lastLessonId = lessonId;
  });
}

/**
 * 记录一局完成：手动复原（solve）或慢动作复原（restore）。
 * 只有计时模式下的手动复原才刷新最佳成绩，慢放不算入最佳时间。
 */
function recordSession(payload) {
  var p = payload || {};
  var sizeKey = String(p.size);
  if (SIZES.indexOf(Number(p.size)) === -1) {
    return Promise.resolve({ data: null, error: { code: 'INVALID_SIZE', message: '不支持的魔方阶数' } });
  }
  var mode = p.mode === 'restore' ? 'restore' : 'solve';
  var elapsedMs = Math.max(0, Math.round(Number(p.elapsedMs) || 0));
  var steps = Math.max(0, Math.round(Number(p.steps) || 0));
  var slowSteps = Math.max(0, Math.round(Number(p.slowSteps) || 0));

  return saveState(function (state) {
    var play = state.plays[sizeKey] || createEmptyPlay();
    play.count += 1;
    if (mode === 'restore') {
      play.restores += 1;
      state.totalSlowSteps += slowSteps || steps;
    } else if (p.timed && elapsedMs > 0) {
      if (!play.bestMs || elapsedMs < play.bestMs) play.bestMs = elapsedMs;
      if (!play.bestSteps || (steps > 0 && steps < play.bestSteps)) play.bestSteps = steps;
    }
    state.plays[sizeKey] = play;
  });
}

function resetState() {
  try {
    wx.removeStorageSync(STORAGE_KEY);
    return Promise.resolve({ data: createDefaultState(), error: null });
  } catch (e) {
    return Promise.resolve(fail('清除本地记录失败，请稍后重试'));
  }
}

module.exports = {
  STORAGE_KEY: STORAGE_KEY,
  createDefaultState: createDefaultState,
  getState: getState,
  setLessonCompleted: setLessonCompleted,
  touchLesson: touchLesson,
  recordSession: recordSession,
  resetState: resetState
};
