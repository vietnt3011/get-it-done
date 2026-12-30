/* Logic thuần, không đụng tới giao diện: test được riêng. */
(function (g) {
/* === GỘP TỪNG Ô (giống hệt nhau trong core.js và Code.gs) === */
const CELLS = {
  lists: ['name', 'color', 'order', 'deleted'],
  tasks: ['title', 'listId', 'stage', 'due', 'time', 'priority', 'tags', 'subtasks', 'notes', 'repeat', 'deleted']
};
const CELL_NAMES = { title: 'Tên việc', listId: 'Nhóm', due: 'Hạn', time: 'Giờ', priority: 'Ưu tiên', tags: 'Tag', subtasks: 'Việc con', notes: 'Ghi chú', repeat: 'Lặp lại' };
const REPLACED = 'Bị thay';
function parseTs(s) { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } }
/**
 * a: bản đang có, b: bản gửi tới, p: các ô b sửa mà chưa đồng bộ, dạng { ô: [mốc b đã biết, ...mốc b tự sửa] }.
 * Mỗi ô lấy bản sửa sau. lost: giá trị bị thay khi hai máy sửa cùng một ô mà không biết nhau.
 */
function mergeCells(kind, a, b, p) {
  const ta = parseTs(a.ts), tb = parseTs(b.ts), ts = {}, rec = Object.assign({}, a), lost = [];
  let newest = 0;
  CELLS[kind].forEach(f => {
    const x = ta[f] || 0, y = tb[f] || 0, av = a[f] || '', bv = b[f] || '', useB = y > x || (y === x && bv > av);
    rec[f] = useB ? bv : av;
    if (f === 'stage') rec.completedAt = (useB ? b : a).completedAt || '';
    if (x || y) ts[f] = Math.max(x, y);
    if (f !== 'deleted') newest = Math.max(newest, x, y);
    if (kind === 'tasks' && CELL_NAMES[f] && p && p[f] && x !== y && p[f].indexOf(x) < 0 && av !== bv) {
      lost.push({ f: f, value: useB ? av : bv, by: rec[f], at: Math.min(x, y) });
    }
  });
  // Sửa sau khi máy khác đã xoá: giữ lại việc
  if (rec.deleted && newest > (ts.deleted || 0)) rec.deleted = '';
  if (kind === 'tasks') rec.createdAt = [a.createdAt, b.createdAt].filter(Boolean).sort()[0] || '';
  rec.updatedAt = (a.updatedAt || '') > (b.updatedAt || '') ? a.updatedAt : b.updatedAt || '';
  rec.ts = Object.keys(ts).length ? JSON.stringify(ts) : '';
  return { rec: rec, lost: lost };
}
/** Dòng lịch sử ghi lại giá trị bị thay. Mã cố định nên gửi lại nhiều lần cũng không bị trùng. */
function replacedNote(taskId, l, listName) {
  const show = v => !v ? '(trống)' : l.f === 'listId' ? listName(v) || v : l.f === 'due' ? v.split('-').reverse().join('/') :
    l.f === 'repeat' ? { daily: 'Hằng ngày', weekdays: 'Ngày làm việc', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' }[v.split(':')[0]] || v : v;
  const long = l.f === 'notes' || l.f === 'subtasks', at = new Date(l.at).toISOString();
  return { id: 'thay-' + taskId + '-' + l.f + '-' + l.at, taskId: taskId, at: at, stage: REPLACED, updatedAt: at, deleted: '',
    text: CELL_NAMES[l.f] + (long ? ' bị thay, bản cũ:\n' + show(l.value) : ': ' + show(l.value) + ', bị thay bằng ' + show(l.by)) };
}
/** Nội dung cập nhật mới nhất trong các dòng lịch sử của một việc. */
function latestText(updates) {
  let best = null;
  updates.forEach(u => { if (!u.deleted && u.text && u.stage !== REPLACED && (!best || u.at > best.at)) best = u; });
  return best ? best.text : '';
}
/* === HẾT PHẦN GỘP === */
  const STAGES = ['Chưa làm', 'Đang làm', 'Chờ', 'Xong'];
  const FIELDS = {
    lists: ['id', 'name', 'color', 'order', 'updatedAt', 'deleted', 'ts'],
    tasks: ['id', 'listId', 'title', 'latest', 'stage', 'due', 'time', 'priority', 'tags', 'subtasks', 'notes', 'repeat',
      'createdAt', 'completedAt', 'updatedAt', 'deleted', 'ts'],
    updates: ['id', 'taskId', 'at', 'stage', 'text', 'updatedAt', 'deleted']
  };
  const p2 = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const parse = s => { const a = s.split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };

  function addMonths(s, n, day) {
    const d = parse(s), y = d.getFullYear(), m = d.getMonth() + n;
    const last = new Date(y, m + 1, 0).getDate();
    return ymd(new Date(y, m, Math.min(day || d.getDate(), last)));
  }
  /** repeat: daily | weekdays | weekly | monthly:31 | yearly. Kỳ kế tiếp sau hạn cũ và không nằm trong quá khứ. */
  function nextDue(due, repeat, today) {
    const [kind, day] = repeat.split(':');
    const start = due || today;
    let s = start, i = 0;
    do {
      i++;
      if (kind === 'daily') s = addDays(s, 1);
      else if (kind === 'weekdays') { do s = addDays(s, 1); while ([0, 6].includes(parse(s).getDay())); }
      else if (kind === 'weekly') s = addDays(s, 7);
      else if (kind === 'monthly') s = addMonths(start, i, Number(day) || 0);
      else if (kind === 'yearly') s = addMonths(start, 12 * i);
      else return '';
    } while (s < today);
    return s;
  }
  /** Lặp hằng tháng nhớ ngày gốc, để việc ngày 31 không bị trôi thành ngày 28. */
  const anchorRepeat = (kind, due, today) => kind === 'monthly' ? 'monthly:' + Number((due || today).slice(8)) : kind;

  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const parseSubs = s => String(s || '').split('\n').filter(x => x.trim())
    .map(l => ({ done: /^\[x\]/i.test(l), text: l.replace(/^\[[ x]?\]\s*/i, '') }));
  const fmtSubs = a => a.filter(x => x.text.trim()).map(x => (x.done ? '[x] ' : '[ ] ') + x.text.trim()).join('\n');
  const splitTags = s => [...new Set(String(s || '').split(/[,\s]+/).map(x => x.replace(/^#/, '')).filter(Boolean))];

  function clean(kind, r) {
    const o = {};
    FIELDS[kind].forEach(f => { o[f] = r[f] == null ? '' : String(r[f]); });
    o.deleted = /^(1|true)$/i.test(o.deleted) ? '1' : '';
    if (kind === 'tasks') {
      if (!STAGES.includes(o.stage)) o.stage = STAGES[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(o.due)) o.due = '';
      if (!/^\d{2}:\d{2}$/.test(o.time)) o.time = '';
    }
    if (kind === 'lists' && !/^#[0-9a-f]{6}$/i.test(o.color)) o.color = '#5b6b7b';
    return o;
  }
  /** Khi nạp file backup: thêm dòng thiếu, cứu dòng đã xoá, còn lại bản mới hơn thắng. */
  function restoreChoice(local, rec) {
    if (!local) return 'add';
    if (local.deleted && !rec.deleted) return 'revive';
    return rec.updatedAt > local.updatedAt ? 'replace' : 'keep';
  }
  /** Mốc sửa luôn tăng, kể cả khi đồng hồ các máy lệch nhau. */
  function stamp(prev) {
    const now = new Date().toISOString();
    return prev && prev >= now ? new Date(Date.parse(prev) + 1).toISOString() : now;
  }
  /** Sửa một dòng: chỉ đóng mốc giờ cho những ô thật sự đổi (hoặc được chỉ định trong force). */
  function edit(kind, rec, patch, force) {
    const old = clean(kind, rec), o = clean(kind, { ...rec, ...patch, ts: rec.ts });
    o.updatedAt = stamp(rec.updatedAt); o._d = 1;
    if (!CELLS[kind]) return o;
    const ts = parseTs(old.ts), p = { ...rec._p }, now = Date.parse(o.updatedAt);
    CELLS[kind].forEach(f => {
      if (o[f] === old[f] && !(force || []).includes(f)) return;
      p[f] = [...(p[f] || [ts[f] || 0]), now]; ts[f] = now;
    });
    o.ts = Object.keys(ts).length ? JSON.stringify(ts) : ''; o._p = p;
    return o;
  }
  /** Nhận một dòng từ Sheet khi máy này có thể đang có sửa đổi chưa gửi. */
  function receive(kind, local, remote) {
    if (!local || !local._d) return { rec: { ...remote, _d: 0 }, lost: [] };
    if (!CELLS[kind]) return { rec: remote.updatedAt >= local.updatedAt ? { ...remote, _d: 0 } : local, lost: [] };
    const m = mergeCells(kind, remote, local, local._p), ts = parseTs(m.rec.ts), p = {};
    Object.keys(local._p || {}).forEach(f => { if (local._p[f].includes(ts[f])) p[f] = local._p[f]; });
    return { rec: { ...m.rec, _d: 1, _p: p }, lost: m.lost };
  }
  g.Core = { CELLS, REPLACED, mergeCells, replacedNote, latestText, edit, receive, STAGES, FIELDS, ymd, parse, addDays, nextDue, anchorRepeat, norm, parseSubs, fmtSubs, splitTags, clean, restoreChoice, stamp };
})(typeof globalThis !== 'undefined' ? globalThis : this);
