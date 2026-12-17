/** 展示格式化工具 */

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

/** 毫秒 -> mm:ss.d（例如 01:07.4）；不足 1 分钟也保留 00: 前缀，便于对齐。 */
function formatTime(ms) {
  var value = Math.max(0, Math.round(Number(ms) || 0));
  var totalTenths = Math.floor(value / 100);
  var tenths = totalTenths % 10;
  var totalSeconds = Math.floor(totalTenths / 10);
  var seconds = totalSeconds % 60;
  var minutes = Math.floor(totalSeconds / 60);
  return pad2(minutes) + ':' + pad2(seconds) + '.' + tenths;
}

/** 毫秒 -> 适合分享/记录卡片的短文本，例如 23.6 秒 或 1 分 07 秒 */
function formatTimeText(ms) {
  var value = Math.max(0, Math.round(Number(ms) || 0));
  if (!value) return '暂无';
  if (value < 60000) return (value / 1000).toFixed(1) + ' 秒';
  var totalSeconds = Math.round(value / 1000);
  var minutes = Math.floor(totalSeconds / 60);
  var seconds = totalSeconds % 60;
  return minutes + ' 分 ' + pad2(seconds) + ' 秒';
}

function sizeLabel(size) {
  return size === 2 ? '2×2' : size === 3 ? '3×3' : size === 4 ? '4×4' : size + '×' + size;
}

function sizeFullName(size) {
  return size === 2 ? '二阶' : size === 3 ? '三阶' : size === 4 ? '四阶' : size + ' 阶';
}

function difficultyLabel(size) {
  if (size === 2) return '入门';
  if (size === 3) return '经典';
  return '进阶';
}

module.exports = {
  formatTime: formatTime,
  formatTimeText: formatTimeText,
  sizeLabel: sizeLabel,
  sizeFullName: sizeFullName,
  difficultyLabel: difficultyLabel
};
