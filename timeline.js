// Concert timeline date maths. coTime is '' (off), 'all', 'YYYY', 'YYYY-MM', 'YYYY-MM-DD'; a trailing 'u' means "that part is unknown".
(function (root) {
  const inTime = function (d, t) {
    if (t === 'all') return true;
    if (t.slice(-1) === 'u') { const p = t.slice(0, -2); return d.slice(0, p.length) === p && d.length === p.length; }
    return d.slice(0, t.length) === t;
  };
  const upTime = function (t) { return t === 'all' || t.length === 4 || t === '0000' ? 'all' : t.slice(0, t.length === 6 || t.length === 7 ? 4 : 7); };
  const api = { inTime: inTime, upTime: upTime };
  if (typeof module === 'object') module.exports = api; else root.SRTime = api;
})(this);
