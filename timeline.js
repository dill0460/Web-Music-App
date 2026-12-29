// Concert timeline date maths. coTime is '' (off), 'all', 'YYYY', 'YYYY-MM', 'YYYY-MM-DD'; a trailing 'u' means "that part is unknown".
(function (root) {
  const inTime = function (d, t) {
    if (t === 'all') return true;
    if (t.slice(-1) === 'u') { const p = t.slice(0, -2); return d.slice(0, p.length) === p && d.length === p.length; }
    return d.slice(0, t.length) === t;
  };
  const upTime = function (t) { return t === 'all' || t.length === 4 || t === '0000' ? 'all' : t.slice(0, t.length === 6 || t.length === 7 ? 4 : 7); };
  // for videos the app finds by itself, where only the title says what it is (the PC rebuild also checks the picture)
  const isAudio = function (title) { return /\baudio\b|\bsbd\b|\baud\b|soundboard/i.test(title) && !/video|multi.?cam|pro.?shot|4k|1080|enhanced|lossless|remaster/i.test(title); };
  const api = { inTime: inTime, upTime: upTime, isAudio: isAudio };
  if (typeof module === 'object') module.exports = api; else root.SRTime = api;
})(this);
