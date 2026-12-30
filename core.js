/* Logic thuần, không đụng tới giao diện: test được riêng. */
(function (g) {
/* === GỘP TỪNG Ô (giống hệt nhau trong core.js và Code.gs) === */
const CELLS = {
  lists: ['name', 'color', 'order', 'deleted'],
  tasks: ['title', 'listId', 'stage', 'due', 'time', 'priority', 'tags', 'subtasks', 'notes', 'repeat', 'order', 'deleted']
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
    if (f !== 'deleted' && f !== 'order') newest = Math.max(newest, x, y);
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
/* === CÂU NHẬP VÀ LỊCH (giống hệt nhau trong core.js và Code.gs) === */
const qPad = n => ('0' + n).slice(-2);
const qYmd = d => d.getFullYear() + '-' + qPad(d.getMonth() + 1) + '-' + qPad(d.getDate());
const qStrip = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
/** Nhận cả bản gõ có dấu lẫn không dấu của một cụm từ. */
const qAny = list => list.split('|').map(p => p === qStrip(p) ? p : p + '|' + qStrip(p)).join('|');
const Q_DAYS = { 'chủ nhật': 0, 'hai': 1, 'ba': 2, 'tư': 3, 'năm': 4, 'sáu': 5, 'bảy': 6, sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const Q_EN = 'sunday|monday|tuesday|wednesday|thursday|friday|saturday';
const Q_PART = 'sáng|trưa|chiều|tối|đêm';
const Q_PART_TIME = { 'sáng': '09:00', 'trưa': '12:00', 'chiều': '14:00', 'tối': '20:00', 'đêm': '22:00' };
/**
 * Tách ngày giờ khỏi câu nhập: "mua hoa today" -> { title: 'Mua hoa', due: hôm nay, time: '' }.
 * dated: câu có nói rõ ngày. Không chắc là ngày giờ thì để nguyên trong tên việc.
 */
function parseQuick(text, now) {
  const raw = String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate(), dow = now.getDay();
  const day = (n) => new Date(y, m, d + n);
  let s = raw, due = null, time = '', part = '';
  // Thử từng chỗ khớp; fn trả false nghĩa là chỗ đó không phải ngày giờ
  const take = (src, fn) => {
    const re = new RegExp('(^|[\\s,(])(?:(?:vào lúc|vào|lúc|hạn chót|hạn|deadline|trước|on|at|by)\\s+)?(?:' + src + ')(?=$|[\\s,.;!?)])', 'gi');
    let k;
    while ((k = re.exec(s))) {
      if (fn(k.slice(2), s.slice(0, k.index + k[1].length).trim(), k[0].slice(k[1].length)) !== false) {
        s = (s.slice(0, k.index) + ' ' + s.slice(k.index + k[0].length)).replace(/\s+/g, ' ').trim();
        return true;
      }
      re.lastIndex = k.index + Math.max(1, k[0].length - 1);
    }
    return false;
  };
  const partOf = w => { w = w.toLowerCase(); return Q_PART.split('|').filter(p => p === w || qStrip(p) === w)[0] || ''; };
  const setPart = w => { if (w) part = partOf(w); };
  const every = before => /(^|\s)(mỗi|hằng|hàng|every|từ)$/i.test(before);

  // 30 phút nữa, 2 tiếng nữa
  take('(\\d{1,3}) (' + qAny('phút|tiếng|giờ') + ') (?:' + qAny('nữa') + ')', k => {
    const at = new Date(now.getTime() + k[0] * (/^ph/i.test(k[1]) ? 60000 : 3600000));
    due = new Date(at.getFullYear(), at.getMonth(), at.getDate()); time = qPad(at.getHours()) + ':' + qPad(at.getMinutes());
  });
  // 15h, 15h30, 15:30, 3h chiều, 9h rưỡi, 3pm
  if (!time) {
    const setTime = (h, mi, p, literal) => {
      if (h > 23 || mi > 59) return false;
      const w = p ? (/^[ap]m$/i.test(p) ? p.toLowerCase() : partOf(p)) : '';
      if (w === 'am') { if (h === 12) h = 0; } else if (w === 'pm' || w === 'chiều' || w === 'tối') { if (h < 12) h += 12; }
      else if (w === 'trưa') { if (h < 4) h += 12; } else if (w === 'đêm') { if (h >= 6 && h < 12) h += 12; else if (h === 12) return false; }
      else if (!w && !literal && h >= 1 && h <= 6) h += 12; // "họp 3h" là 3 giờ chiều
      time = qPad(h) + ':' + qPad(mi);
      if (w && w.length > 2) part = w;
    };
    const P = '(?: ?(' + qAny(Q_PART) + ')(?! (?:nay|mai|hôm|ngày|thứ|chủ|t[2-7]|\\d)))?', no = b => /(^|\s)(trong|within|mất|khoảng|tỉ lệ|tỷ lệ|từ)$/i.test(b);
    take('(\\d{1,2}) ?(?:h|giờ) ?(\\d{2}|rưỡi)?' + P, (k, b) => {
      if (no(b)) return false;
      // "3h" mà phía sau hoặc trước có "sáng mai/chiều nay" thì buổi đó quyết định
      const near = !k[2] && new RegExp('(?:^|\\s)(' + qAny(Q_PART) + ') (?:nay|mai|qua|thứ|t[2-7]|chủ|ngày|\\d)', 'i').exec(s);
      return setTime(+k[0], k[1] ? (/^r/i.test(k[1]) ? 30 : +k[1]) : 0, k[2] || (near && near[1]), k[0][0] === '0');
    }) ||
    take('(\\d{1,2}):(\\d{2}) ?(am|pm|' + qAny(Q_PART) + ')?', (k, b) => no(b) ? false : setTime(+k[0], +k[1], k[2], true)) ||
    take('(\\d{1,2})(?::(\\d{2}))? ?(am|pm)', (k, b) => (no(b) || +k[0] > 12 || +k[0] < 1) ? false : setTime(+k[0], +(k[1] || 0), k[2]));
  }

  const B = '(?:(' + qAny(Q_PART) + ') )?';
  const full = Y => Y.length === 2 ? 2000 + +Y : +Y;
  // Ngày/tháng không ghi năm: lấy lần sắp tới; vừa qua chưa lâu thì là đang nhắc chuyện cũ
  const setDate = (D, M, Y, sure) => {
    const make = yy => { const t = new Date(yy, M - 1, D); return t.getMonth() === M - 1 && t.getDate() === +D ? t : null; };
    let t = make(Y ? full(Y) : y);
    if (!t || (Y && t < day(0))) return false;
    if (t < day(0)) { if (day(0) - t < 90 * 86400000) return false; t = make(y + 1); if (!t) return false; }
    if (!Y && !sure && t > day(92)) return false; // xa quá: nhiều khả năng là tên chiến dịch, kỳ số liệu
    due = t;
  };
  // "từ 1/1", "từ 19:00 ngày 12/9", "nửa ngày 26/2", "16/1 - 15/2", "tháng 1 tháng 2" không phải là hạn
  const notDue = (b, all) => /(^|\s)(từ( \d\S*)?|nửa|tháng|-|–|đến)$/i.test(b) || /^ ?(-|–|đến) ?\d/.test(s.slice(s.indexOf(all, b.length) + all.length));
  const sure = all => /^(vào|hạn|deadline|trước|by)/i.test(all);
  const wd = (w, week) => {
    const n = Q_DAYS[Object.keys(Q_DAYS).filter(x => x === w || qStrip(x) === w)[0]];
    const idx = (n + 6) % 7, cur = (dow + 6) % 7; // tuần bắt đầu từ thứ 2
    if (/sau|tới|toi|next/i.test(week || '')) return day(idx - cur + 7);
    if (/này|nay|this/i.test(week || '')) return idx < cur ? null : day(idx - cur);
    return day(((idx - cur + 7) % 7) || 7);
  };
  const setWd = (w, week) => { const t = wd(w.toLowerCase(), week); if (!t) return false; due = t; };
  const num = { 2: 'hai', 3: 'ba', 4: 'tư', 5: 'năm', 6: 'sáu', 7: 'bảy' };
  const W = '(?: (tuần sau|tuan sau|tuần tới|tuan toi|tuần này|tuan nay|này|tới|sau))?';
  if (!due) {
    take('(\\d{4})-(\\d{1,2})-(\\d{1,2})', k => setDate(+k[2], +k[1], k[0])) ||
    take(B + '(?:(?:' + qAny('ngày') + ') )?(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?', (k, b, all) => {
      if (notDue(b, all) || (k[1] === '24' && k[2] === '7')) return false;
      if (setDate(+k[1], +k[2], k[3], sure(all)) === false) return false; setPart(k[0]);
    }) ||
    take(B + '(?:(?:' + qAny('ngày') + ') )?(\\d{1,2}) (?:tháng) (\\d{1,2})(?: năm (\\d{4}))?', (k, b, all) => {
      if (notDue(b, all) || setDate(+k[1], +k[2], k[3], sure(all)) === false) return false; setPart(k[0]);
    }) ||
    take('(?:the )?day after tomorrow|' + qAny('ngày kia|ngày mốt'), () => { due = day(2); }) ||
    take('tonight', () => { due = day(0); part = 'tối'; }) ||
    take(B + '(?:' + qAny('hôm nay|ngày hôm nay') + '|hnay|today|tdy)', k => { due = day(0); setPart(k[0]); }) ||
    take(B + '(?:' + qAny('ngày mai') + '|tomorrow|tmrw|tmr|tmrow)', k => { due = day(1); setPart(k[0]); }) ||
    take('(' + qAny(Q_PART) + ') (nay|mai)', k => { due = day(/nay/i.test(k[1]) ? 0 : 1); setPart(k[0]); }) ||
    take('(\\d{1,3}) (' + qAny('ngày|tuần') + ') (?:' + qAny('nữa|tới') + ')|in (\\d{1,3}) (days?|weeks?)', k => {
      due = day((k[0] || k[2]) * (/^(t|w)/i.test(k[1] || k[3]) ? 7 : 1));
    }) ||
    take(B + '(?:thứ ([2-7]|hai|ba|tư|năm|sáu|bảy)|(chủ nhật|chu nhat))' + W, (k, b) => {
      if (every(b) || (k[1] && /(^|\s)(lần|người|bước|phần|quý|tuần|đợt|tháng)$/i.test(b))) return false;
      if (setWd(k[2] ? 'chủ nhật' : num[k[1]] || k[1], k[3]) === false) return false; setPart(k[0]);
    }) ||
    // "T7" còn có nghĩa là tháng 7, chỉ nhận khi đi cùng buổi, giờ hoặc tuần
    take(B + '(t[2-7]|cn)' + W, (k, b) => {
      if (every(b) || !(k[0] || k[2] || (time && !part))) return false;
      if (setWd(/^c/i.test(k[1]) ? 'chủ nhật' : num[k[1][1]], k[2]) === false) return false; setPart(k[0]);
    }) ||
    take('(?:(this|next) )?(' + Q_EN + ')', (k, b) => every(b) ? false : setWd(k[1], k[0])) ||
    // "mai" đứng một mình: tránh tên người, cây mai, khuyến mãi gõ thiếu dấu
    take('(mai)', (k, b, all) => {
      const after = s.slice(s.indexOf(all, b.length) + all.length);
      if (/(^|\s)(chị|anh|em|cô|bạn|bà|chú|bác|ms|mr|cây|cành|ban|sao|khuyến|khuyen|chi|co|với|của|cho)$/i.test(b)) return false;
      if (/^ (mối|một|táng)(\s|$)/i.test(after)) return false;
      if (k[0] !== 'mai' && (b || /^ \p{Lu}/u.test(after))) return false;
      due = day(1);
    });
  }
  const title = s.replace(/^[\s,.;:-]+|[\s,;:-]+$/g, '').replace(/\s+([,.;!?)])/g, '$1');
  const cap = t => /^\p{Ll}+(?=$|[^\p{L}\p{N}])/u.test(t) ? t[0].toUpperCase() + t.slice(1) : t;
  if (!title || (!due && !time)) return { title: cap(raw), due: '', time: '', dated: false };
  if (!time && due && part) time = Q_PART_TIME[part];
  const dated = !!due;
  if (!due) due = time > qPad(now.getHours()) + ':' + qPad(now.getMinutes()) ? day(0) : day(1);
  return { title: cap(title), due: qYmd(due), time: time, dated: dated };
}

/** Lịch chuẩn iCalendar: đọc được bằng Lịch Apple, Google Calendar, Outlook. */
function buildIcs(tasks) {
  const esc = v => String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const utc = d => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Get it done//VI', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Get it done',
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M'];
  tasks.forEach(t => {
    const d = t.due.split('-').map(Number), at = new Date(t.updatedAt || 0);
    out.push('BEGIN:VEVENT', 'UID:' + String(t.id).replace(/[^\w~.-]/g, '_') + '@get-it-done', 'DTSTAMP:' + utc(isNaN(at) ? new Date(0) : at));
    if (t.time) {
      const h = t.time.split(':').map(Number);
      out.push('DTSTART:' + utc(new Date(d[0], d[1] - 1, d[2], h[0], h[1])), 'DURATION:PT15M');
    } else out.push('DTSTART;VALUE=DATE:' + t.due.replace(/-/g, ''), 'DURATION:P1D', 'TRANSP:TRANSPARENT');
    out.push('SUMMARY:' + esc(t.title), 'DESCRIPTION:' + esc([t.group ? 'Nhóm: ' + t.group : '', t.latest ? 'Mới nhất: ' + t.latest : '', t.notes].filter(Boolean).join('\n')));
    // Có giờ: báo trước 10 phút. Cả ngày: báo lúc 8 giờ sáng
    out.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(t.title), 'TRIGGER:' + (t.time ? '-PT10M' : 'PT8H'), 'END:VALARM', 'END:VEVENT');
  });
  out.push('END:VCALENDAR');
  // Mỗi dòng tối đa 75 byte, không cắt giữa một chữ
  return out.map(l => {
    let r = '', n = 0;
    Array.from(l).forEach(c => { const p = c.codePointAt(0), b = p < 128 ? 1 : p < 2048 ? 2 : p < 65536 ? 3 : 4; if (n + b > 73) { r += '\r\n '; n = 1; } r += c; n += b; });
    return r;
  }).join('\r\n') + '\r\n';
}
/**
 * Vị trí của một việc trên trục phút. Chưa xếp thì theo hạn; đã xếp thì theo số trong ô order.
 * Hai loại dùng chung một trục nên so sánh được với nhau.
 */
function sortKey(t) {
  if (t.order !== '' && t.order != null && isFinite(t.order)) return Number(t.order);
  if (!t.due) return 1e9;
  const a = t.due.split('-').map(Number), h = t.time ? t.time.split(':').map(Number) : [23, 59];
  return Date.UTC(a[0], a[1] - 1, a[2], h[0], h[1]) / 60000;
}
/** Vị trí cho việc mới: trên mọi việc đang mở. */
function topOrder(tasks) {
  let min = Infinity;
  tasks.forEach(t => { if (!t.deleted && t.stage !== 'Xong') min = Math.min(min, sortKey(t)); });
  return isFinite(min) ? Number((min - 1).toFixed(6)) : 0;
}
/* === HẾT CÂU NHẬP VÀ LỊCH === */
  const STAGES = ['Chưa làm', 'Đang làm', 'Chờ', 'Xong'];
  const FIELDS = {
    lists: ['id', 'name', 'color', 'order', 'updatedAt', 'deleted', 'ts'],
    tasks: ['id', 'listId', 'title', 'latest', 'stage', 'due', 'time', 'priority', 'tags', 'subtasks', 'notes', 'repeat',
      'createdAt', 'completedAt', 'updatedAt', 'deleted', 'ts', 'order'],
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

  function byOrder(a, b) {
    const d = sortKey(a) - sortKey(b);
    return d || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }
  /** seq: các việc theo thứ tự mới, m: việc vừa thả. Trả về [[vị trí, order]], sửa càng ít việc càng tốt. */
  function reorder(seq, m) {
    const k = seq.map(sortKey), n = seq.length, round = x => Number(x.toFixed(6));
    const ok = out => { const v = k.slice(); out.forEach(([i, x]) => { v[i] = x; }); return v.every((x, i) => !i || v[i - 1] < x || (!out.some(o => o[0] === i || o[0] === i - 1) && v[i - 1] === x)); };
    const pack = out => out.map(([i, x]) => [i, String(x)]);
    if (m < n - 1) {
      const one = [[m, round(m ? (k[m - 1] + k[m + 1]) / 2 : k[1] - 1)]];
      if (ok(one)) return pack(one);
    }
    if (m > 0) { // trùng vị trí hoặc thả cuối: dồn cả cụm trùng nhau lên ngay trước mốc đó, việc mới sẽ nằm sau
      const v = k[m - 1]; let a = m - 1, b = m;
      while (a > 0 && k[a - 1] === v) a--;
      while (b < n - 1 && k[b + 1] === v) b++;
      const c = b - a + 1, lo = a ? k[a - 1] : v - 1, e = Math.min(0.001, (v - lo) / (c + 1)), run = [];
      for (let i = a; i <= b; i++) run.push([i, round(v - (b - i + 1) * e)]);
      if (ok(run)) return pack(run);
    }
    const end = Math.max(...k);
    return pack(seq.map((t, i) => [i, round(end - (n - i))]));
  }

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
  g.Core = { sortKey, topOrder, byOrder, reorder, parseQuick, buildIcs, CELLS, REPLACED, mergeCells, replacedNote, latestText, edit, receive, STAGES, FIELDS, ymd, parse, addDays, nextDue, anchorRepeat, norm, parseSubs, fmtSubs, splitTags, clean, restoreChoice, stamp };
})(typeof globalThis !== 'undefined' ? globalThis : this);
