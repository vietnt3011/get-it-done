'use strict';
const C = Core, $ = s => document.querySelector(s);
const KINDS = ['lists', 'tasks', 'updates'];
const DATA = { lists: new Map(), tasks: new Map(), updates: new Map() };
let meta = { url: '', key: '', since: 0, epoch: '', syncedAt: '' };
let byTask = new Map();
const ui = { view: 'today', q: '', f: { list: '', stage: '', tag: '', prio: '' }, open: null, editUpd: null, detail: null, doneMax: 100, draft: '' };
const net = { busy: false, again: false, err: '' };
let db, timer, pendingRender = false;
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('cong-viec') : { postMessage() {} };

/* ---------- Tiện ích ---------- */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const today = () => C.ymd(new Date());
const live = k => [...DATA[k].values()].filter(r => !r.deleted);
const lists = () => live('lists').sort((a, b) => Number(a.order) - Number(b.order) || a.name.localeCompare(b.name, 'vi'));
const listOf = t => DATA.lists.get(t.listId) || { name: 'Không có nhóm', color: '#5b6b7b' };
const latestOf = t => C.latestText(byTask.get(t.id) || []);
const isDone = t => t.stage === 'Xong';
const historyOf = id => (byTask.get(id) || []).filter(u => !u.deleted).sort((a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0);
const ICON = {
  today: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4"/>', next: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
  all: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>', board: '<path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"/>',
  done: '<path d="M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M8.5 12l2.5 2.5 4.5-5"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  tick: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  fold: '<path d="M6 9l6 6 6-6"/>', grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>', more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>', gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0"/>'
};
const ic = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
function dayName(s) {
  const t = today();
  if (s === t) return 'Hôm nay';
  if (s === C.addDays(t, 1)) return 'Ngày mai';
  if (s === C.addDays(t, -1)) return 'Hôm qua';
  const d = C.parse(s);
  return `${DOW[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}${s.slice(0, 4) !== t.slice(0, 4) ? '/' + s.slice(0, 4) : ''}`;
}
function when(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : `${dayName(C.ymd(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const REPEAT = { '': 'Không lặp', daily: 'Hằng ngày', weekdays: 'Ngày làm việc', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' };
const opts = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
const stageOpts = cur => opts(C.STAGES.map(s => [s, s]), cur);
const listOpts = cur => opts(lists().map(l => [l.id, l.name]), cur);
function toast(msg, label, fn) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>` + (label ? `<button>${esc(label)}</button>` : '');
  if (label) el.querySelector('button').onclick = () => { el.classList.remove('show'); fn(); };
  el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 6000);
}

/* ---------- Bộ nhớ trên máy (IndexedDB) ---------- */
const openDb = () => new Promise((ok, no) => {
  const r = indexedDB.open('cong-viec', 1);
  r.onupgradeneeded = () => { KINDS.forEach(k => r.result.createObjectStore(k, { keyPath: 'id' })); r.result.createObjectStore('meta'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const txDone = tx => new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
async function loadAll() {
  const tx = db.transaction([...KINDS, 'meta']);
  const get = q => new Promise(ok => { q.onsuccess = () => ok(q.result); });
  const [l, t, u, m] = await Promise.all([...KINDS.map(k => get(tx.objectStore(k).getAll())), get(tx.objectStore('meta').get('sync'))]);
  [l, t, u].forEach((rows, i) => { DATA[KINDS[i]] = new Map(rows.map(r => [r.id, r])); });
  if (m) meta = m;
  reindex();
}
function reindex() {
  byTask = new Map();
  DATA.updates.forEach(u => { if (!byTask.has(u.taskId)) byTask.set(u.taskId, []); byTask.get(u.taskId).push(u); });
}
/** recs: [[kind, record]]. Ghi nguyên khối, xong mới báo cho các tab khác. */
async function persist(recs) {
  recs.forEach(([k, r]) => DATA[k].set(r.id, r));
  if (recs.some(([k]) => k === 'updates')) reindex();
  const tx = db.transaction([...KINDS, 'meta'], 'readwrite');
  recs.forEach(([k, r]) => tx.objectStore(k).put(r));
  tx.objectStore('meta').put(meta, 'sync');
  try { await txDone(tx); chan.postMessage('changed'); }
  catch (e) { toast('Không lưu được trên máy này. Kiểm tra dung lượng trống.'); throw e; }
}
function edited(kind, rec, patch, force) {
  return [kind, C.edit(kind, rec, patch, force)];
}
async function save(...recs) {
  if (recs.length) { undos.push(stepOf(recs)); if (undos.length > 100) undos.shift(); redos.length = 0; }
  return apply(recs);
}
async function apply(recs) {
  const p = persist(recs);
  render(); queueSync(1200);
  await p;
}

/* ---------- Hoàn tác, làm lại ---------- */
/* Mỗi bước nhớ từng dòng trước và sau thao tác. Chỉ có trong lần mở app này. */
const undos = [], redos = [];
const stepOf = recs => ({ rows: recs.map(([k, r]) => ({ k, id: r.id, was: DATA[k].get(r.id) || { ...r, deleted: '1' }, now: r })) });
/** Gộp các bước sau mốc `from` thành một, vì chúng do cùng một lần kéo thả. */
function joinSteps(from) {
  while (undos.length > 1 && undos[undos.length - 1] !== from && undos[undos.length - 2] !== from) {
    const b = undos.pop(), a = undos[undos.length - 1];
    b.rows.forEach(y => { const x = a.rows.find(z => z.k === y.k && z.id === y.id); if (x) x.now = y.now; else a.rows.push(y); });
  }
}
/** Trả lại từng ô mà bước này đã đổi; ô đã bị sửa tiếp ở chỗ khác thì giữ nguyên. */
function revert(step) {
  const v = x => x == null ? '' : String(x), out = [];
  step.rows.forEach(({ k, id, was, now }) => {
    const cur = DATA[k].get(id), patch = {};
    if (!cur) return;
    C.FIELDS[k].forEach(f => { if (!['id', 'updatedAt', 'ts', 'latest'].includes(f) && v(was[f]) !== v(now[f]) && v(cur[f]) === v(now[f])) patch[f] = v(was[f]); });
    if (v(was.stage) !== v(now.stage) && !('stage' in patch)) delete patch.completedAt; // giờ xong đi theo trạng thái
    if (Object.keys(patch).length) out.push(edited(k, cur, patch));
  });
  return out;
}
/** Chạy fn (có vẽ lại danh sách) mà con trỏ vẫn ở ô thêm việc hoặc ô tìm. */
function keepFocus(fn) {
  const a = document.activeElement, sel = a && (a.id === 'q' ? '#q' : a.name === 'title' && a.closest('.add') ? '.add [name=title]' : '');
  const at = sel && a.selectionStart, was = typing === a;
  fn();
  const el = sel && $(sel); if (!el || el === a) return;
  el.focus({ preventScroll: true }); el.setSelectionRange(at, at); if (was) typing = el;
}
/** step: bước cụ thể (nút trên thông báo); bỏ trống thì lấy bước gần nhất. */
function undo(step, from = undos, to = redos) {
  const back = from === redos, i = step ? from.indexOf(step) : from.length - 1;
  if (i < 0) { if (!step) toast(back ? 'Không còn gì để làm lại' : 'Không còn gì để hoàn tác'); return; }
  const [s] = from.splice(i, 1), recs = revert(s);
  if (!recs.length) return toast('Chỗ này đã được sửa ở nơi khác nên giữ nguyên');
  const next = stepOf(recs);
  to.push(next); keepFocus(() => apply(recs));
  if (ui.detail) redrawDetail();
  const t = s.rows.find(x => x.k === 'tasks'), u = s.rows[0], r = t || u;
  const name = r.k === 'updates' ? (DATA.tasks.get(r.now.taskId) || {}).title : r.now.title || r.now.name;
  toast((back ? 'Đã làm lại: ' : 'Đã hoàn tác: ') + short(name || ''), back ? 'Hoàn tác' : 'Làm lại', () => undo(next, to, from));
}
const redo = () => undo(null, redos, undos);
const short = s => s.length > 40 ? s.slice(0, 40) + '…' : s;
/** Nút Hoàn tác trên thông báo, dành cho đúng bước vừa lưu. */
const undoLast = () => { const s = undos[undos.length - 1]; return () => undo(s); };
/* Đang gõ chữ thì để trình duyệt tự hoàn tác phần chữ đó. */
let typing = null;
const isText = el => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search)$/.test(el.type)));
document.addEventListener('input', e => { if (isText(e.target)) typing = e.target; }, true);
// Chuyển sang ô khác mới tính là thôi gõ; rời cửa sổ rồi quay lại đúng ô đó thì vẫn đang gõ
document.addEventListener('focusin', e => { if (e.target !== typing) typing = null; });
document.addEventListener('submit', () => { typing = null; }, true);
document.addEventListener('keydown', e => {
  const z = e.code === 'KeyZ' || /^z$/i.test(e.key), y = e.ctrlKey && !e.metaKey && /^y$/i.test(e.key);
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing || !(z || y) || drag || $('#modal').open || $('#pop').open) return;
  const a = document.activeElement;
  if (isText(a) && (a === typing || (a.value && (a.id === 'q' || a.closest('.add'))))) return;
  e.preventDefault();
  if (y || e.shiftKey) redo(); else undo();
});

/* ---------- Thao tác ---------- */
function addTask(title, listId, due, time) {
  const now = new Date().toISOString();
  return save(edited('tasks', { id: uid() }, { title, listId, due, time: time || '', stage: 'Chưa làm', order: String(C.topOrder(live('tasks'))), createdAt: now }));
}
/** Câu nhập + ô ngày trên form -> việc sẽ tạo. Câu chỉ có giờ thì dùng ngày đang chọn nếu là ngày sau. */
function quick(f) {
  const q = C.parseQuick(f.elements.title.value, new Date()), due = f.elements.due.value;
  if (!q.due) return { ...q, due, found: false };
  return { ...q, due: !q.dated && due > today() ? due : q.due, found: true };
}
const dueText = t => dayName(t.due) + (t.time ? ' ' + t.time : '');
/** Thêm một mốc vào lịch sử của việc; đổi trạng thái luôn nếu khác. */
function progress(t, text, stage) {
  text = text.trim();
  const now = new Date().toISOString(), out = [], patch = { stage };
  if (!text && stage === t.stage) return [];
  out.push(edited('updates', { id: uid() }, { taskId: t.id, at: now, text, stage }));
  if (stage === 'Xong' && !isDone(t)) {
    patch.completedAt = now;
    if (t.repeat) {
      const due = C.nextDue(t.due, t.repeat, today());
      const id = t.id.split('~')[0] + '~' + due, old = DATA.tasks.get(id);
      if (due && (!old || old.deleted)) out.push(edited('tasks', { ...(old || {}), id }, {
        ...t, id, due, stage: 'Chưa làm', latest: '', completedAt: '', deleted: '', order: '', createdAt: now,
        subtasks: C.fmtSubs(C.parseSubs(t.subtasks).map(s => ({ ...s, done: false }))) }));
    }
  } else if (stage !== 'Xong') {
    patch.completedAt = '';
    if (isDone(t) && t.repeat) { // mở lại: bỏ kỳ kế tiếp nếu chưa ai đụng vào
      const n = DATA.tasks.get(t.id.split('~')[0] + '~' + C.nextDue(t.due, t.repeat, C.ymd(new Date(t.completedAt || now))));
      if (n && !n.deleted && !isDone(n) && !historyOf(n.id).length) out.push(edited('tasks', n, { deleted: '1' }));
    }
  }
  out.push(edited('tasks', t, patch, ['stage'])); // trạng thái luôn theo lần cập nhật sau cùng
  return out;
}
function setStage(t, stage) {
  const recs = progress(t, '', stage);
  if (!recs.length) return;
  save(...recs);
  if (stage === 'Xong') toast('Đã xong: ' + short(t.title), 'Hoàn tác', undoLast());
}

/* ---------- Đồng bộ ---------- */
const dirtyCount = () => KINDS.reduce((n, k) => { DATA[k].forEach(r => { if (r._d) n++; }); return n; }, 0);
function queueSync(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }
async function sync() {
  if (!meta.url) return;
  if (net.busy) { net.again = true; return; }
  net.busy = true; drawSide();
  try {
    for (let round = 0; round < 60; round++) {
      let room = 400;
      const sent = [], changes = {};
      KINDS.forEach(k => {
        changes[k] = [];
        for (const r of DATA[k].values()) {
          if (!room) break;
          if (!r._d) continue;
          const o = {}; C.FIELDS[k].forEach(f => { o[f] = r[f]; });
          if (r._p) o.p = r._p;
          changes[k].push(o); sent.push([k, r.id, r.updatedAt]); room--;
        }
      });
      const target = meta.url;
      const res = await fetch(target, { method: 'POST', body: JSON.stringify({ key: meta.key, since: meta.since, epoch: meta.epoch, changes }) });
      const data = await res.json();
      if (meta.url !== target) break;
      if (!data.ok) throw Object.assign(new Error(data.error), { server: true });
      const out = [];
      sent.forEach(([k, id, at]) => { const r = DATA[k].get(id); if (r && r.updatedAt === at) out.push([k, { ...r, _d: 0, _p: undefined }]); });
      const acked = new Map(out.map(([k, r]) => [k + r.id, r]));
      KINDS.forEach(k => (data[k] || []).forEach(raw => {
        const rec = C.clean(k, raw);
        const m = C.receive(k, acked.get(k + rec.id) || DATA[k].get(rec.id), rec);
        out.push([k, m.rec]);
        m.lost.forEach(l => { const n = C.replacedNote(rec.id, l, id => (DATA.lists.get(id) || {}).name); if (!DATA.updates.has(n.id)) out.push(['updates', { ...n, _d: 1 }]); });
      }));
      if (meta.epoch && meta.epoch !== data.epoch) { // Sheet khác: đẩy lại toàn bộ dữ liệu của máy này
        const got = new Set(out.map(([k, r]) => k + r.id));
        KINDS.forEach(k => DATA[k].forEach(r => { if (!got.has(k + r.id)) out.push([k, { ...r, _d: 1, _p: undefined }]); }));
      }
      meta = { ...meta, since: data.rev, epoch: data.epoch, cal: data.cal || '', syncedAt: new Date().toISOString() };
      const pulled = KINDS.some(k => (data[k] || []).length);
      await persist(out);
      net.err = '';
      if (pulled) softRender();
      if (!dirtyCount()) break;
    }
  } catch (e) {
    net.err = e.server ? (e.message === 'bad_key' ? 'Sai mã khoá' : e.message === 'busy' ? 'Sheet đang bận, sẽ thử lại' : 'Lỗi từ Sheet: ' + e.message)
      : navigator.onLine ? 'Chưa kết nối được với Sheet' : 'offline';
  }
  net.busy = false; drawSide();
  if (net.again) { net.again = false; queueSync(300); }
}
function syncText() {
  const n = dirtyCount();
  if (!meta.url) return 'Chỉ lưu trên máy này';
  if (!navigator.onLine || net.err === 'offline') return n ? `Mất mạng, ${n} thay đổi chờ gửi` : 'Mất mạng, vẫn dùng bình thường';
  if (net.busy) return 'Đang đồng bộ…';
  if (net.err) return net.err;
  return n ? `${n} thay đổi chờ gửi` : 'Đã đồng bộ ' + (meta.syncedAt ? when(meta.syncedAt).split(' ').pop() : '');
}
function connect(url, key) {
  meta = { url, key, since: 0, epoch: '', syncedAt: '' };
  const all = [];
  KINDS.forEach(k => DATA[k].forEach(r => all.push([k, { ...r, _d: 1, _p: undefined }])));
  return persist(all).then(sync);
}

/* ---------- Vẽ giao diện ---------- */
function visible() {
  const t0 = today(), tasks = live('tasks');
  return { t0, tasks, open: tasks.filter(t => !isDone(t)) };
}
const byDue = C.byOrder;

function drawSide() {
  const { t0, open } = visible();
  const nav = (v, icon, label, n) => `<button class="nav${ui.view === v ? ' on' : ''}" data-act="view" data-v="${esc(v)}">${icon}<span>${esc(label)}</span><span class="n">${n || ''}</span></button>`;
  $('#side').innerHTML = nav('today', ic('today'), 'Hôm nay', open.filter(t => t.due && t.due <= t0).length) +
    nav('next', ic('next'), 'Sắp tới', open.filter(t => t.due > t0).length) + nav('all', ic('all'), 'Tất cả', open.length) +
    nav('board', ic('board'), 'Bảng Kanban') + nav('done', ic('done'), 'Đã xong') +
    `<h2>Nhóm việc <button data-act="newList" aria-label="Thêm nhóm việc">${ic('plus')}</button></h2>` +
    lists().map(l => `<div class="grp">${nav('list:' + l.id, `<span class="dot" style="--c:${esc(l.color)}"></span>`, l.name, open.filter(t => t.listId === l.id).length)}<button class="more" data-act="editList" data-id="${esc(l.id)}" aria-label="Sửa nhóm ${esc(l.name)}">${ic('more')}</button></div>`).join('') +
    `<div class="push"></div><button class="nav sync" data-act="settings">${ic('gear')}<span>${esc(syncText())}</span></button>`;
  const tab = (v, icon, label, act) => `<button data-act="${act || 'view'}" data-v="${v}" class="${ui.view === v ? 'on' : ''}">${ic(icon)}${label}</button>`;
  $('#tabs').innerHTML = tab('today', 'today', 'Hôm nay') + tab('next', 'next', 'Sắp tới') + tab('all', 'all', 'Tất cả') + tab('board', 'board', 'Bảng') + tab('', 'menu', 'Nhóm', 'openSide');
}

/** Mỗi thông tin dưới tên việc là một nút: bấm vào để sửa ngay tại chỗ. */
function metaLine(t, hideGroup, hideStage) {
  const l = listOf(t), fin = isDone(t), late = !fin && t.due && t.due < today(), subs = C.parseSubs(t.subtasks), tags = C.splitTags(t.tags);
  const b = (q, name, html, cls) => `<button class="${cls || ''}" data-act="quick" data-q="${q}" data-id="${esc(t.id)}" title="Sửa ${name}" aria-haspopup="dialog">${html}</button>`;
  return `<div class="meta">${hideGroup ? '' : b('listId', 'nhóm', `<span class="dot" style="--c:${esc(l.color)}"></span>${esc(l.name)}`, 'g')}` +
    (hideStage ? (fin && t.completedAt ? `<span>Xong ${esc(when(t.completedAt))}</span>` : '') : b('stage', 'trạng thái', esc(fin && t.completedAt ? 'Xong ' + when(t.completedAt) : t.stage), 's' + C.STAGES.indexOf(t.stage))) +
    (fin ? '' : t.due ? b('due', 'ngày giờ', esc(dueText(t)), late ? 'late' : '') : b('due', 'ngày giờ', 'Thêm hạn')) +
    (t.repeat ? b('repeat', 'lặp lại', esc(REPEAT[t.repeat.split(':')[0]] || '')) : '') +
    (t.priority ? b('priority', 'ưu tiên', 'Ưu tiên ' + esc(t.priority.toLowerCase()), t.priority === 'Cao' ? 'late' : '') : '') +
    (subs.length ? b('subtasks', 'việc con', `${subs.filter(s => s.done).length}/${subs.length} việc con`) : '') +
    (tags.length ? b('tags', 'tag', tags.map(x => '#' + esc(x)).join(' ')) : '') +
    (fin || !missing(t, hideGroup).length ? '' : `<button class="plus" data-act="quick" data-q="more" data-id="${esc(t.id)}" title="Thêm thông tin" aria-label="Thêm thông tin cho việc: ${esc(t.title)}" aria-haspopup="dialog">${ic('plus')}</button>`) + '</div>';
}
/** Những thông tin chưa hiện trên dòng nên chưa có chỗ để bấm. */
const missing = (t, hideGroup) => [[hideGroup, 'listId', 'Nhóm'], [!t.priority, 'priority', 'Ưu tiên'], [!t.repeat, 'repeat', 'Lặp lại'], [!t.subtasks, 'subtasks', 'Việc con'], [!t.tags, 'tags', 'Tag']].filter(x => x[0]).map(x => x.slice(1));
function timeline(t, where) {
  const ed = ui.editUpd && DATA.updates.get(ui.editUpd);
  const editing = ed && ed.taskId === t.id;
  return `<form class="comp" data-form="progress" data-id="${esc(t.id)}">
    <input type="text" name="text" autocomplete="off" aria-label="Cập nhật mới" placeholder="Việc này đến đâu rồi?" value="${editing ? esc(ed.text) : ''}">
    <select name="stage" aria-label="Trạng thái">${stageOpts(editing ? ed.stage : t.stage)}</select>
    <button class="btn">${editing ? 'Lưu' : 'Cập nhật'}</button></form>
    <ol class="tl">${historyOf(t.id).map(u => `<li>${esc(u.text || 'Chuyển sang ' + u.stage)}<small><span>${esc(when(u.at))}</span>${u.stage === C.REPLACED ? '<span>Hai máy cùng sửa</span>' : u.text ? `<span>${esc(u.stage)}</span>` : ''}
      ${u.text && u.stage !== C.REPLACED ? `<button data-act="editUpd" data-id="${esc(u.id)}" data-w="${where}">Sửa</button>` : ''}<button data-act="delUpd" data-id="${esc(u.id)}">Xoá</button></small></li>`).join('')}
    <li>${esc(t.title)}<small><span>Tạo việc ${esc(when(t.createdAt))}</span></small></li></ol>`;
}
const grip = t => `<button class="grip" data-id="${esc(t.id)}" title="Kéo để xếp thứ tự" aria-label="Xếp thứ tự: ${esc(t.title)}. Dùng phím mũi tên lên, xuống">${ic('grip')}</button>`;
function row(t, hideGroup) {
  const h = historyOf(t.id), open = ui.open === t.id, latest = latestOf(t), n = h.filter(u => u.stage !== C.REPLACED).length;
  return `<div class="task${isDone(t) ? ' done' : ''}" data-id="${esc(t.id)}"${ui.q || isDone(t) ? '' : ' data-drag'}><button class="chk" data-act="toggle" data-id="${esc(t.id)}" aria-label="${isDone(t) ? 'Mở lại' : 'Đánh dấu xong'}: ${esc(t.title)}">${ic('tick')}</button>
    <div><button class="ttl" data-act="detail" data-id="${esc(t.id)}">${esc(t.title)}</button>
    ${isDone(t) && !h.length && !open ? '' : `<button class="now${latest ? '' : ' none'}" data-act="hist" data-id="${esc(t.id)}" aria-expanded="${open}">${latest ? `<b>${esc(latest)}</b><i>${n} lần cập nhật</i>` : n ? `${n} lần đổi trạng thái` : 'Cập nhật trạng thái'}</button>`}
    ${metaLine(t, hideGroup)}</div>${ui.q || isDone(t) ? '' : grip(t)}${open ? `<div class="hist">${timeline(t, 'row')}</div>` : ''}</div>`;
}
/* Mục nào đang thu gọn: nhớ riêng trên từng máy, không đồng bộ. */
let folded = new Set();
try { folded = new Set(JSON.parse(localStorage.getItem('folded') || '[]')); } catch (e) { /* không đọc được thì coi như mở hết */ }
function block(title, rows, cls, hideGroup, extra) {
  if (!rows.length) return '';
  const inner = `${extra || ''}${esc(title)} <small>${rows.length}</small>`, can = !ui.q && ['today', 'next', 'all'].includes(ui.view);
  const key = ui.view + '|' + title, shut = can && folded.has(key);
  return `<h3 class="${cls || ''}">${can ? `<button class="fold" data-act="fold" data-k="${esc(key)}" aria-expanded="${!shut}">${ic('fold')}${inner}</button>` : inner}</h3>` +
    (shut ? '' : `<div class="list">${rows.map(t => row(t, hideGroup)).join('')}</div>`);
}
const none = s => `<div class="list empty">${s}</div>`;

function filters() {
  const tags = [...new Set(live('tasks').flatMap(t => C.splitTags(t.tags)))].sort();
  const s = (k, label, arr) => `<select data-filter="${k}" aria-label="${label}">${opts([['', label], ...arr], ui.f[k])}</select>`;
  return `<div class="filters">${s('list', 'Mọi nhóm', lists().map(l => [l.id, l.name]))}${s('stage', 'Mọi trạng thái', C.STAGES.map(x => [x, x]))}` +
    s('prio', 'Mọi ưu tiên', ['Cao', 'Vừa', 'Thấp'].map(x => [x, x])) + (tags.length ? s('tag', 'Mọi tag', tags.map(x => [x, '#' + x])) : '') + '</div>';
}
const pass = t => (!ui.f.list || t.listId === ui.f.list) && (!ui.f.stage || t.stage === ui.f.stage) && (!ui.f.prio || t.priority === ui.f.prio) && (!ui.f.tag || C.splitTags(t.tags).includes(ui.f.tag));

function results() {
  const { t0, tasks, open } = visible(), v = ui.view;
  if (ui.q.trim()) {
    const words = C.norm(ui.q).split(/\s+/).filter(Boolean);
    const hit = tasks.filter(t => pass(t) && (s => words.every(w => s.includes(w)))(C.norm([t.title, t.notes, t.tags, t.subtasks, listOf(t).name, ...historyOf(t.id).map(u => u.text)].join(' '))))
      .sort((a, b) => isDone(a) - isDone(b) || (isDone(a) ? (a.completedAt < b.completedAt ? 1 : -1) : byDue(a, b)));
    return hit.length ? block('Kết quả', hit.slice(0, 200)) + (hit.length > 200 ? `<p class="note">Đang hiện 200/${hit.length} việc. Gõ thêm từ để thu hẹp.</p>` : '') : none('Không tìm thấy việc nào.');
  }
  if (v === 'today') {
    const late = open.filter(t => t.due && t.due < t0).sort(byDue), now = open.filter(t => t.due === t0).sort(byDue);
    const fin = tasks.filter(t => isDone(t) && t.completedAt && C.ymd(new Date(t.completedAt)) === t0);
    return block('Quá hạn', late, 'late') + block('Hôm nay', now) + (late.length + now.length ? '' : none('Hôm nay không còn việc nào.')) + block('Đã xong hôm nay', fin);
  }
  if (v === 'next') {
    const days = {};
    open.filter(t => t.due > t0).sort(byDue).forEach(t => (days[t.due] = days[t.due] || []).push(t));
    return Object.keys(days).sort().map(d => block(dayName(d), days[d])).join('') || none('Chưa có việc nào được hẹn sau hôm nay.');
  }
  if (v === 'done') {
    const d = tasks.filter(t => isDone(t) && pass(t)).sort((a, b) => a.completedAt < b.completedAt ? 1 : -1);
    return block('Đã xong', d.slice(0, ui.doneMax)).replace(/<small>\d+/, '<small>' + d.length) + (d.length > ui.doneMax ? '<div class="row"><button class="btn2" data-act="moreDone">Xem thêm</button></div>' : '') || none('Chưa có việc nào xong.');
  }
  if (v === 'board') {
    const since = C.addDays(t0, -7);
    return '<div class="board">' + C.STAGES.map(s => {
      const ts = tasks.filter(t => t.stage === s && pass(t) && (s !== 'Xong' || (t.completedAt && C.ymd(new Date(t.completedAt)) >= since))).sort(byDue);
      return `<section class="col" data-stage="${s}"><h3>${s} <small>${s === 'Xong' ? ts.length + ' trong 7 ngày' : ts.length}</small></h3>` + ts.map(t =>
        `<div class="kard" data-id="${esc(t.id)}"${ui.q ? '' : ' data-drag'}>${ui.q ? '' : grip(t)}<button class="ttl" data-act="detail" data-id="${esc(t.id)}">${esc(t.title)}</button>${latestOf(t) ? `<p>${esc(latestOf(t))}</p>` : ''}${metaLine(t, false, true)}<select data-stagesel="${esc(t.id)}" aria-label="Trạng thái của ${esc(t.title)}">${stageOpts(t.stage)}</select></div>`).join('') + '</section>';
    }).join('') + '</div>';
  }
  if (v.startsWith('list:')) {
    const ts = open.filter(t => t.listId === v.slice(5)).sort(byDue), n = tasks.filter(t => isDone(t) && t.listId === v.slice(5)).length;
    return (block('Đang mở', ts, '', true) || none('Nhóm này không còn việc nào đang mở.')) + (n ? `<div class="row"><button class="btn2" data-act="listDone" data-id="${esc(v.slice(5))}">Xem ${n} việc đã xong</button></div>` : '');
  }
  const ts = open.filter(pass).sort(byDue);
  return lists().map(l => block(l.name, ts.filter(t => t.listId === l.id), '', true, `<span class="dot" style="--c:${esc(l.color)}"></span>`)).join('') +
    block('Không có nhóm', ts.filter(t => !DATA.lists.get(t.listId) || DATA.lists.get(t.listId).deleted)) || none('Không có việc nào.');
}
function render() {
  pendingRender = false;
  drawSide();
  const v = ui.view, l = v.startsWith('list:') && DATA.lists.get(v.slice(5));
  if (v.startsWith('list:') && (!l || l.deleted)) { ui.view = 'all'; return render(); }
  const name = l ? l.name : { today: 'Hôm nay', next: 'Sắp tới', all: 'Tất cả', board: 'Bảng Kanban', done: 'Đã xong' }[v];
  const d = new Date(), main = $('#main'), top = main.scrollTop, old = main.querySelector('.add');
  const keep = old && { list: old.listId.value, due: old.due.value };
  const listId = l ? l.id : keep && ui.addView === v ? keep.list : (lists()[0] || {}).id;
  const due = keep && ui.addView === v ? keep.due : v === 'today' ? today() : '';
  ui.addView = v;
  main.innerHTML = `<div class="wrap${v === 'board' ? ' wide' : ''}"><header><h1>${esc(name)}</h1>${v === 'today' ? `<p>${DOW[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}</p>` : ''}
    <input type="search" id="q" placeholder="Tìm trong mọi việc" aria-label="Tìm việc" value="${esc(ui.q)}"></header>` +
    (v !== 'done' && !ui.q ? `<form class="add" data-form="add"><input type="text" name="title" autocomplete="off" placeholder="Thêm việc, VD: làm báo cáo mai 15h" aria-label="Tên việc mới" value="${esc(ui.draft)}"><select name="listId" aria-label="Nhóm">${listOpts(listId)}</select><input type="date" name="due" aria-label="Hạn" value="${due}"><button class="btn">Thêm</button><p class="hint" aria-live="polite"></p></form>` : '') +
    (ui.q || ['all', 'board', 'done'].includes(v) ? filters() : '') + `<div id="res">${results()}</div></div>`;
  main.scrollTop = top;
  hint();
}
function hint() {
  const f = $('.add'); if (!f) return;
  const q = quick(f);
  f.querySelector('.hint').textContent = q.found ? `${q.title} · ${dueText(q)}` : '';
}
/** Có dữ liệu mới từ máy khác nhưng đang gõ dở: đợi gõ xong mới vẽ lại. */
function softRender() {
  const a = document.activeElement;
  if (drag) { pendingRender = true; return; }
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { pendingRender = true; return; }
  render();
  if (ui.detail && $('#detail').open) redrawDetail();
}
document.addEventListener('focusout', () => setTimeout(() => { if (pendingRender) softRender(); }, 50));

/* ---------- Chi tiết việc ---------- */
function drawDetail() {
  const t = DATA.tasks.get(ui.detail), dlg = $('#detail');
  if (!t || t.deleted) { dlg.close(); return; }
  const kind = t.repeat.split(':')[0], subs = C.parseSubs(t.subtasks), top = dlg.scrollTop;
  dlg.innerHTML = `<div class="dh"><h2>Chi tiết việc</h2><button class="x" data-act="close" aria-label="Đóng">${ic('x')}</button></div>
    <textarea class="big" data-f="title" rows="2" aria-label="Tên việc">${esc(t.title)}</textarea>
    <h4>Trạng thái</h4>${timeline(t, 'detail')}
    <div class="fg"><label>Nhóm<select data-f="listId">${listOpts(t.listId)}</select></label>
    <label>Ưu tiên<select data-f="priority">${opts([['', 'Không'], ['Thấp', 'Thấp'], ['Vừa', 'Vừa'], ['Cao', 'Cao']], t.priority)}</select></label>
    <label>Hạn<input type="date" data-f="due" value="${esc(t.due)}"></label><label>Giờ<input type="time" data-f="time" value="${esc(t.time)}"></label>
    <label>Lặp lại<select data-f="repeat">${opts(Object.entries(REPEAT), kind)}</select></label>
    <label>Tag<input type="text" data-f="tags" placeholder="seo, map" value="${esc(C.splitTags(t.tags).join(', '))}"></label>
    <label class="full">Ghi chú<textarea data-f="notes" rows="4">${esc(t.notes)}</textarea></label></div>
    <h4>Việc con</h4><div id="subs">${subs.concat({ done: false, text: '' }).map((s, i) => `<div class="sub"><input type="checkbox" data-sub ${s.done ? 'checked' : ''} aria-label="Xong việc con ${i + 1}"><input type="text" data-sub value="${esc(s.text)}" placeholder="${i === subs.length ? 'Thêm việc con' : ''}" aria-label="Việc con ${i + 1}"></div>`).join('')}</div>
    <div class="row">${t.due && !isDone(t) ? `<a class="btn2" target="_blank" rel="noopener" href="${esc(googleLink(t))}">Thêm vào Google Calendar</a><button class="btn2" data-act="icsOne" data-id="${esc(t.id)}">Thêm vào Lịch Apple</button>` : ''}<button class="btn2 danger" data-act="delTask" data-id="${esc(t.id)}">Xoá việc</button></div>`;
  dlg.scrollTop = top;
}
/** Vẽ lại khung chi tiết mà giữ phần cập nhật đang gõ dở. */
function redrawDetail() {
  const old = $('#detail .comp'), keep = old && touchedForm(old) && [old.elements.text.value, old.elements.stage.value];
  drawDetail();
  const f = $('#detail .comp'); if (keep && f && $('#detail').open) [f.elements.text.value, f.elements.stage.value] = keep;
}
const calTask = t => ({ ...t, group: listOf(t).name, latest: latestOf(t) });
function googleLink(t) {
  const day = s => s.replace(/-/g, ''), z = d => d.toISOString().replace(/[-:]|\.\d{3}/g, ''), at = new Date(`${t.due}T${t.time || '00:00'}`);
  const dates = t.time ? z(at) + '/' + z(new Date(at.getTime() + 15 * 60000)) : day(t.due) + '/' + day(C.addDays(t.due, 1));
  return 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: t.title, dates, details: 'Nhóm: ' + listOf(t).name });
}
const feedUrl = () => meta.url && meta.cal ? meta.url + '?cal=' + meta.cal : '';
function openDetail(id) { ui.detail = id; ui.editUpd = null; drawDetail(); if (!$('#detail').open) $('#detail').showModal(); }
$('#detail').addEventListener('close', () => { // sự kiện này có thể tới trễ, khi người dùng đã sang việc khác
  if ($('#detail').open) return;
  ui.detail = null; ui.editUpd = null;
  if (drag) pendingRender = true; else keepFocus(render);
});

/* ---------- Sửa nhanh tại chỗ ---------- */
const QNAME = { stage: 'Trạng thái', due: 'Ngày giờ', listId: 'Nhóm', priority: 'Ưu tiên', repeat: 'Lặp lại', tags: 'Tag', subtasks: 'Việc con', more: 'Thêm thông tin' };
const quickAt = () => ui.quick && ($(`#main [data-act=quick][data-q="${ui.quick.from}"][data-id="${CSS.escape(ui.quick.id)}"]`) || $(`#main [data-act=quick][data-id="${CSS.escape(ui.quick.id)}"]`));
function openQuick(id, q) {
  const t = DATA.tasks.get(id); if (!t) return;
  ui.quick = { id, q, from: q, was: t }; drawQuick();
}
const subLine = s => `<div class="sub"><input type="checkbox" ${s.done ? 'checked' : ''} aria-label="Đã xong"><input type="text" value="${esc(s.text)}" placeholder="Thêm việc con" aria-label="Việc con"></div>`;
function drawQuick() {
  const { q, was: t } = ui.quick, dlg = $('#pop'), t0 = today(), mon = C.addDays(t0, (8 - C.parse(t0).getDay()) % 7 || 7);
  const menu = (arr, cur) => arr.map(([v, l, c]) => `<button type="button" class="opt" data-act="choose" data-v="${esc(v)}"${v === cur ? ' aria-current="true"' : ''}>${c ? `<span class="dot" style="--c:${esc(c)}"></span>` : ''}<span>${esc(l)}</span>${v === cur ? ic('tick') : ''}</button>`).join('');
  const body = {
    stage: () => menu(C.STAGES.map(x => [x, x]), t.stage),
    listId: () => menu(lists().map(l => [l.id, l.name, l.color]), t.listId),
    priority: () => menu([['Cao', 'Cao'], ['Vừa', 'Vừa'], ['Thấp', 'Thấp'], ['', 'Không']], t.priority),
    repeat: () => menu(Object.entries(REPEAT), t.repeat.split(':')[0]),
    more: () => menu(missing(t, !$(`#main [data-q=listId][data-id="${CSS.escape(t.id)}"]`))),
    due: () => menu([[t0, 'Hôm nay'], [C.addDays(t0, 1), 'Ngày mai'], [mon, 'Thứ 2 tới, ' + mon.split('-').reverse().slice(0, 2).map(Number).join('/')], ...(t.due ? [['', 'Bỏ hạn']] : [])], t.due || null) +
      `<div class="two"><label>Ngày<input type="date" name="due" value="${esc(t.due)}"></label><label>Giờ<input type="time" name="time" value="${esc(t.time)}"></label></div><button class="btn">Lưu</button>`,
    tags: () => `<label>Cách nhau bằng dấu phẩy<input type="text" name="tags" autocomplete="off" placeholder="seo, map" value="${esc(C.splitTags(t.tags).join(', '))}"></label><button class="btn">Lưu</button>`,
    subtasks: () => `<div class="subs">${C.parseSubs(t.subtasks).concat({ done: false, text: '' }).map(subLine).join('')}</div><button class="btn">Lưu</button>`
  }[q]();
  dlg.innerHTML = `<form data-form="quick"><h2>${QNAME[q]}</h2>${body}</form>`;
  dlg.setAttribute('aria-label', QNAME[q] + ': ' + t.title);
  if (!dlg.open) dlg.showModal();
  placeQuick();
  const f = dlg.querySelector('[aria-current]') || (q === 'subtasks' ? [...dlg.querySelectorAll('[type=text]')].pop() : dlg.querySelector('.opt,input')); if (f) f.focus({ preventScroll: true });
}
/** Đặt khung ngay dưới chỗ vừa bấm; hết chỗ thì lật lên trên. */
function placeQuick() {
  const dlg = $('#pop'), at = quickAt(); if (!dlg.open || !at) return;
  const r = at.getBoundingClientRect(), w = dlg.offsetWidth, h = dlg.offsetHeight;
  const y = r.bottom + 6 + h <= innerHeight - 8 ? r.bottom + 6 : r.top - 6 - h;
  dlg.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  dlg.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
}
function closeQuick() { if ($('#pop').open) $('#pop').close(); const b = quickAt(); ui.quick = null; if (b) b.focus({ preventScroll: true }); }
/** Lưu những gì đang gõ trong khung nhỏ rồi đóng. Chỉ ghi ô thật sự đổi so với lúc mở. */
function leaveQuick() {
  if (!ui.quick) return;
  const { id, q, was } = ui.quick, f = $('#pop form'), t = DATA.tasks.get(id); let patch = {};
  if (q === 'due') {
    let due = f.elements.due.value; const time = f.elements.time.value;
    if (!due && time && !was.due) due = today();
    if (due !== was.due) patch = fieldPatch(t, 'due', due);
    if ((due ? time : '') !== was.time) patch.time = due ? time : '';
  } else if (q === 'tags') { const v = C.splitTags(f.elements.tags.value).join(', '); if (v !== C.splitTags(was.tags).join(', ')) patch.tags = v; }
  else if (q === 'subtasks') { const v = C.fmtSubs([...f.querySelectorAll('.sub')].map(r => ({ done: r.children[0].checked, text: r.children[1].value }))); if (v !== C.fmtSubs(C.parseSubs(was.subtasks))) patch.subtasks = v; }
  if (t && Object.keys(patch).length) save(edited('tasks', t, patch));
  closeQuick();
}
function pickQuick(v) {
  const { id, q, was } = ui.quick, t = DATA.tasks.get(id);
  if (q === 'more') { ui.quick.q = v; return drawQuick(); }
  if (q === 'due') { $('#pop [name=due]').value = v; return leaveQuick(); }
  if (v !== (q === 'repeat' ? was.repeat.split(':')[0] : was[q])) { if (q === 'stage') setStage(t, v); else save(edited('tasks', t, fieldPatch(t, q, v))); }
  closeQuick();
}
$('#pop').addEventListener('keydown', e => {
  const step = { ArrowUp: -1, ArrowDown: 1 }[e.key], all = [...$('#pop').querySelectorAll('.opt')], i = all.indexOf(document.activeElement);
  if (step && i >= 0) { e.preventDefault(); all[(i + step + all.length) % all.length].focus(); }
});
$('#main').addEventListener('scroll', placeQuick); addEventListener('resize', placeQuick);

/* ---------- Hộp thoại ---------- */
function modal(html) { $('#modal').innerHTML = html; if (!$('#modal').open) $('#modal').showModal(); }
const head = t => `<div class="dh"><h2>${t}</h2><button class="x" data-act="close" aria-label="Đóng">${ic('x')}</button></div>`;
function listModal(l) {
  const others = l ? lists().filter(x => x.id !== l.id) : [];
  modal(head(l ? 'Sửa nhóm việc' : 'Thêm nhóm việc') + `<form data-form="list" data-id="${l ? esc(l.id) : ''}"><div class="fg"><label>Tên nhóm<input type="text" name="name" required value="${l ? esc(l.name) : ''}"></label>
    <label>Màu<input type="color" name="color" value="${l ? esc(l.color) : ['#0b6e5b', '#b4531b', '#3a5fa8', '#8b3f7f', '#7a6a12'][lists().length % 5]}"></label></div><button class="btn">Lưu nhóm</button></form>` +
    (others.length ? `<form data-form="delList" data-id="${esc(l.id)}"><h4>Xoá nhóm này</h4><label>Chuyển toàn bộ việc sang<select name="to">${opts(others.map(x => [x.id, x.name]), '')}</select></label><div class="row"><button class="btn2 danger">Chuyển việc và xoá nhóm</button></div></form>` : ''));
}
function settings(msg) {
  modal(head('Cài đặt') + (meta.url ? `<p>${esc(syncText())}</p><div class="row"><button class="btn" data-act="syncNow">Đồng bộ ngay</button><button class="btn2" data-act="copyCode">Chép mã cho thiết bị khác</button><button class="btn2 danger" data-act="disconnect">Ngắt kết nối</button></div>
    <p class="note">Mã này mở được toàn bộ công việc của bạn. Chỉ dán vào thiết bị của bạn.</p>` :
    `<form data-form="connect"><h4>Kết nối Google Sheet</h4><label>Địa chỉ web app, hoặc mã chép từ thiết bị khác<input type="text" name="url" required autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec"></label>
    <div class="fg"><label class="full">Mã khoá (bỏ trống nếu dán mã từ thiết bị khác)<input type="text" name="key" autocomplete="off"></label></div><button class="btn">Kết nối</button></form>`) +
    (msg ? `<p class="err">${esc(msg)}</p>` : '') +
    (feedUrl() ? `<h4>Lịch</h4><p class="note">Việc có hạn tự hiện trong lịch: việc có giờ báo trước 10 phút, việc cả ngày báo lúc 8:00. Ai có địa chỉ này đọc được các việc có hạn của bạn.</p>
    <div class="row"><a class="btn2" href="${esc(feedUrl().replace('https:', 'webcal:'))}">Đăng ký trên Lịch Apple</a><button class="btn2" data-act="copyFeed">Chép địa chỉ cho Google Calendar</button></div>` : '') +
    `<h4>File dữ liệu</h4><p class="note">Nạp file sẽ thêm việc còn thiếu và cứu việc đã xoá. Việc đang có chỉ bị thay khi bản trong file mới hơn.</p>
    <div class="row"><button class="btn2" data-act="export">Tải file backup</button><button class="btn2" data-act="csv">Tải CSV</button><button class="btn2" data-act="pick">Nạp từ file</button></div>
    <input type="file" id="file" accept=".json,application/json" hidden>`);
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importData(data) {
  if (!data || data.app !== 'cong-viec' || !KINDS.every(k => Array.isArray(data[k]))) throw new Error('File này không phải file backup của app.');
  const out = [], n = { add: 0, revive: 0, replace: 0 };
  KINDS.forEach(k => data[k].forEach(raw => {
    if (!raw.id) return;
    const rec = C.clean(k, raw), local = DATA[k].get(rec.id), c = C.restoreChoice(local, rec);
    let next;
    if (c === 'add') next = { ...rec, updatedAt: rec.updatedAt || C.stamp(), _d: 1 };
    else if (c === 'revive') next = C.edit(k, local, rec, ['deleted']);
    else if (rec.ts) { // file có mốc từng ô: gộp từng ô
      next = { ...C.mergeCells(k, local, rec).rec, _d: 1, _p: local._p };
      if (C.FIELDS[k].every(f => (next[f] || '') === (local[f] || ''))) return;
    } else if (c === 'replace') next = C.edit(k, local, rec);
    else return;
    if (k === 'tasks') n[c === 'keep' ? 'replace' : c]++;
    out.push([k, next]);
  }));
  await persist(out); render(); queueSync(200);
  return n;
}

/* ---------- Sự kiện ---------- */
const ACT = {
  view(d) { ui.view = d.v; ui.q = ''; ui.open = null; ui.editUpd = null; ui.doneMax = 100; ui.f = { list: '', stage: '', tag: '', prio: '' }; document.body.classList.remove('side'); render(); $('#main').scrollTop = 0; },
  listDone(d) { ACT.view({ v: 'done' }); ui.f.list = d.id; render(); },
  openSide() { document.body.classList.add('side'); }, closeSide() { document.body.classList.remove('side'); },
  fold(d) {
    if (!folded.delete(d.k)) folded.add(d.k);
    try { localStorage.setItem('folded', JSON.stringify([...folded])); } catch (e) { /* chỉ mất phần ghi nhớ */ }
    render(); const b = document.querySelector(`.fold[data-k="${CSS.escape(d.k)}"]`); if (b) b.focus({ preventScroll: true });
  },
  toggle(d) { const t = DATA.tasks.get(d.id); setStage(t, isDone(t) ? 'Chưa làm' : 'Xong'); },
  detail(d) { openDetail(d.id); }, quick(d) { openQuick(d.id, d.q); }, choose(d) { pickQuick(d.v); },
  hist(d) { ui.open = ui.open === d.id ? null : d.id; ui.editUpd = null; render(); const i = $('.hist input'); if (i && matchMedia('(hover:hover)').matches) i.focus({ preventScroll: true }); },
  editUpd(d) { ui.editUpd = d.id; if (d.w === 'detail') drawDetail(); else render(); const i = $((d.w === 'detail' ? '#detail' : '.hist') + ' .comp input'); if (i) i.focus(); },
  delUpd(d) {
    const u = DATA.updates.get(d.id);
    ui.editUpd = null; save(edited('updates', u, { deleted: '1' })); if (ui.detail) drawDetail();
    toast('Đã xoá mốc cập nhật', 'Hoàn tác', undoLast());
  },
  delTask(d) { save(edited('tasks', DATA.tasks.get(d.id), { deleted: '1' })); const u = undoLast(); $('#detail').close(); toast('Đã xoá việc', 'Hoàn tác', u); },
  close(d, el) { if (el.closest('#detail')) leaveDetail(); else el.closest('dialog').close(); },
  newList() { listModal(); }, editList(d) { listModal(DATA.lists.get(d.id)); },
  settings() { ACT.closeSide(); settings(); }, async syncNow() { await sync(); settings(); },
  async copyCode() { const code = btoa(JSON.stringify([meta.url, meta.key])); try { await navigator.clipboard.writeText(code); toast('Đã chép mã'); } catch (e) { prompt('Chép mã này:', code); } $('#modal').close(); },
  async copyFeed() { try { await navigator.clipboard.writeText(feedUrl()); toast('Đã chép. Trong Google Calendar: Lịch khác > Từ URL'); $('#modal').close(); } catch (e) { prompt('Chép địa chỉ này:', feedUrl()); } },
  icsOne(d) { download('viec.ics', C.buildIcs([calTask(DATA.tasks.get(d.id))]), 'text/calendar'); },
  async disconnect() { if (!confirm('Ngắt kết nối? Dữ liệu vẫn còn trên máy này và trong Sheet.')) return; meta = { url: '', key: '', since: 0, epoch: '', syncedAt: '' }; net.err = ''; await persist([]); settings(); drawSide(); },
  export() { const o = { app: 'cong-viec', exportedAt: new Date().toISOString() }; KINDS.forEach(k => { o[k] = [...DATA[k].values()].map(r => C.clean(k, r)); }); download(`cong-viec ${today()}.json`, JSON.stringify(o), 'application/json'); },
  csv() {
    const q = s => { s = String(s || ''); return '"' + (/^[=+@]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; };
    const rows = [['Việc', 'Nhóm', 'Trạng thái', 'Mới nhất', 'Hạn', 'Giờ', 'Ưu tiên', 'Tag', 'Việc con', 'Ghi chú', 'Tạo lúc', 'Xong lúc', 'Lịch sử']]
      .concat(live('tasks').map(t => [t.title, listOf(t).name, t.stage, latestOf(t), t.due, t.time, t.priority, t.tags, t.subtasks, t.notes, t.createdAt, t.completedAt, historyOf(t.id).map(u => `${when(u.at)}: ${u.text || u.stage}`).join('\n')]));
    download(`cong-viec ${today()}.csv`, '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
  },
  pick() { $('#file').click(); }, moreDone() { ui.doneMax += 200; render(); }
};
/* ---------- Bấm ra ngoài khung sửa: lưu phần đang gõ rồi đóng ---------- */
/** So với giá trị lúc mở khung, để không ghi đè trạng thái vừa nhận từ máy khác khi người dùng chưa đổi gì. */
function touchedForm(f) {
  const { text, stage } = f.elements, was = [...stage.options].find(o => o.defaultSelected);
  return (!!text.value.trim() && text.value.trim() !== text.defaultValue.trim()) || (!!was && stage.value !== was.value);
}
function commitForm(f) { if (f && touchedForm(f)) f.requestSubmit(); }
function leaveDetail() {
  const dlg = $('#detail'), a = document.activeElement;
  if (a && dlg.contains(a)) a.blur(); // ô đang gõ dở được lưu khi mất focus
  commitForm(dlg.querySelector('.comp'));
  if (dlg.open) dlg.close();
}
function leaveModal() {
  const dlg = $('#modal'), con = dlg.querySelector('[data-form=connect]'), l = dlg.querySelector('[data-form=list]');
  if (con && (con.elements.url.value || con.elements.key.value)) return; // đang dán mã kết nối: không làm mất
  if (l && l.elements.name.value.trim() && [l.elements.name, l.elements.color].some(i => i.value !== i.defaultValue)) l.requestSubmit();
  if (dlg.open) dlg.close();
}
let downOut = null;
const outside = (dlg, e) => { const q = dlg.getBoundingClientRect(); return e.target === dlg && (e.clientX < q.left || e.clientX > q.right || e.clientY < q.top || e.clientY > q.bottom); };
document.addEventListener('pointerdown', e => { downOut = e.target.matches && e.target.matches('dialog') && outside(e.target, e) ? e.target : null; }, true);
document.addEventListener('click', e => {
  const t = e.target;
  if (t.matches('dialog')) { // cả lúc nhấn lẫn lúc nhả đều ở ngoài, để bôi đen chữ kéo quá tay không bị đóng
    if (downOut === t && outside(t, e)) ({ detail: leaveDetail, pop: leaveQuick }[t.id] || leaveModal)();
    return;
  }
  if (!ui.open || t.closest('.hist,dialog,#toast')) return;
  const f = $('.hist .comp'), own = t.closest('[data-act=hist]');
  if (own && own.dataset.id === ui.open) { commitForm(f); return; } // nút này tự thu gọn
  const a = document.activeElement, back = a && (a.id === 'q' ? '#q' : a.closest('.add') && a.name ? `.add [name=${a.name}]` : '');
  ui.open = null;
  commitForm(f); ui.editUpd = null; render();
  const el = back && $(back); if (el) el.focus({ preventScroll: true });
}, true);

document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) ACT[el.dataset.act](el.dataset, el); });
document.addEventListener('submit', async e => {
  const f = e.target, kind = f.dataset.form; if (!kind) return;
  e.preventDefault();
  if (kind === 'add') {
    const whole = f.elements.title.value.trim(); if (!whole) return;
    const { title, due, time, found } = quick(f), formDue = f.elements.due.value;
    ui.draft = ''; f.elements.title.value = '';
    if (!lists().length) { const l = edited('lists', { id: uid() }, { name: 'Công việc', color: '#0b6e5b', order: '1' }); persist([l]); await addTask(title, l[1].id, due, time); }
    else {
      const before = new Set(DATA.tasks.keys());
      addTask(title, f.elements.listId.value, due, time);
      const id = [...DATA.tasks.keys()].find(k => !before.has(k));
      if (found) toast(`${title} · ${dueText({ due, time })}`, 'Giữ nguyên câu', () => save(edited('tasks', DATA.tasks.get(id), { title: whole, due: formDue, time: '' })));
    }
    const i = $('.add input'); if (i) i.focus();
  } else if (kind === 'progress') {
    const t = DATA.tasks.get(f.dataset.id), text = f.elements.text.value, stage = f.elements.stage.value, inDetail = !!f.closest('#detail');
    const u = ui.editUpd && DATA.updates.get(ui.editUpd);
    if (u && u.taskId === t.id) {
      if (!text.trim()) return;
      const nu = edited('updates', u, { text: text.trim(), stage }); ui.editUpd = null;
      save(nu);
    } else { const r = progress(t, text, stage); if (!r.length) return; save(...r); if (stage === 'Xong' && !isDone(t)) toast('Đã xong việc', 'Hoàn tác', undoLast()); }
    if (inDetail) drawDetail();
  } else if (kind === 'quick') {
    const subs = f.querySelectorAll('.sub'), last = subs.length && subs[subs.length - 1].children[1];
    if (last && document.activeElement === last && last.value.trim()) { // Enter ở dòng cuối: gõ tiếp việc con nữa
      last.parentNode.insertAdjacentHTML('afterend', subLine({ done: false, text: '' })); last.parentNode.nextSibling.children[1].focus(); placeQuick();
    } else leaveQuick();
  } else if (kind === 'list') {
    const l = DATA.lists.get(f.dataset.id), name = f.elements.name.value.trim(); if (!name) return;
    const r = edited('lists', l || { id: uid(), order: String(Math.max(0, ...lists().map(x => Number(x.order) || 0)) + 1) }, { name, color: f.elements.color.value });
    if (!l) ui.view = 'list:' + r[1].id;
    save(r); $('#modal').close(); ACT.closeSide();
  } else if (kind === 'delList') {
    const id = f.dataset.id, to = f.elements.to.value;
    save(edited('lists', DATA.lists.get(id), { deleted: '1' }), ...live('tasks').filter(t => t.listId === id).map(t => edited('tasks', t, { listId: to })));
    $('#modal').close();
  } else if (kind === 'connect') {
    let url = f.elements.url.value.trim(), key = f.elements.key.value.trim();
    try { const a = JSON.parse(atob(url)); [url, key] = a; } catch (err) { /* là địa chỉ thường */ }
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) return settings('Địa chỉ phải bắt đầu bằng https://script.google.com và kết thúc bằng /exec.');
    if (!key) return settings('Thiếu mã khoá. Trong Sheet, mở menu App Công việc rồi chọn Xem mã kết nối.');
    await connect(url, key); settings();
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') {
    const had = !!ui.q; ui.q = e.target.value;
    if (had !== !!ui.q) { const p = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(p, p); } else $('#res').innerHTML = results();
  } else if (e.target.closest('.add') && e.target.name === 'title') { ui.draft = e.target.value; hint(); }
});
/** Các ô phải đổi theo khi sửa một ô của việc. */
function fieldPatch(t, f, v) {
  const patch = {};
  if (f === 'tags') v = C.splitTags(v).join(', ');
  if (f === 'repeat') v = C.anchorRepeat(v, t.due, today());
  if (f === 'due') { if (t.repeat.startsWith('monthly') && v) patch.repeat = C.anchorRepeat('monthly', v, today()); if (!v) patch.time = ''; }
  if (f === 'time' && v && !t.due) patch.due = today();
  patch[f] = v; return patch;
}
document.addEventListener('change', async e => {
  const el = e.target, d = el.dataset;
  if (d.filter) { ui.f[d.filter] = el.value; render(); }
  else if (el.closest('.add')) hint();
  else if (d.stagesel) setStage(DATA.tasks.get(d.stagesel), el.value);
  else if (d.f) {
    const t = DATA.tasks.get(ui.detail); if (!t) return;
    let v = el.value;
    if (d.f === 'title') { v = v.replace(/\s*\n\s*/g, ' ').trim(); if (!v) { el.value = t.title; return; } }
    save(edited('tasks', t, fieldPatch(t, d.f, v)));
    if (['due', 'time'].includes(d.f)) { setTimeout(() => { if (ui.detail === t.id && !$('#detail').contains(document.activeElement)) drawDetail(); }, 0); const n = DATA.tasks.get(t.id); $('[data-f=due]').value = n.due; $('[data-f=time]').value = n.time; }
  } else if ('sub' in d) {
    const t = DATA.tasks.get(ui.detail); if (!t) return;
    const subs = [...document.querySelectorAll('#subs .sub')].map(r => ({ done: r.children[0].checked, text: r.children[1].value }));
    save(edited('tasks', t, { subtasks: C.fmtSubs(subs) }));
    if (subs[subs.length - 1].text.trim()) { drawDetail(); const a = document.querySelectorAll('#subs input[type=text]'); a[a.length - 1].focus(); }
  } else if (el.id === 'file' && el.files[0]) {
    try { const n = await importData(JSON.parse(await el.files[0].text())); $('#modal').close(); toast(`Đã thêm ${n.add} việc, cứu lại ${n.revive}, cập nhật ${n.replace}`); }
    catch (err) { settings(err instanceof SyntaxError ? 'Không đọc được file này.' : err.message); }
  }
});
/* ---------- Kéo thả xếp thứ tự ---------- */
/* Chuột kéo được từ bất kỳ chỗ nào trên việc; ngón tay thì kéo ở tay nắm, để vẫn cuộn trang được. */
let drag = null;
const siblings = box => [...box.children].filter(x => x.matches('[data-drag]'));
/** Ghi thứ tự đang thấy trong box, việc id là việc vừa chuyển chỗ. */
function saveOrder(box, id) {
  const seq = siblings(box).map(x => DATA.tasks.get(x.dataset.id)), m = seq.findIndex(t => t.id === id);
  if (seq.length < 2 || m < 0) return render();
  save(...C.reorder(seq, m).map(([i, order]) => edited('tasks', seq[i], { order })));
}
function dragMove() {
  const { el, y, x } = drag, main = $('#main'), r = main.getBoundingClientRect();
  if (y < r.top + 60) main.scrollTop -= 10; else if (y > r.bottom - 60) main.scrollTop += 10;
  const board = el.closest('.board');
  let box = el.parentNode;
  if (board) {
    const b = board.getBoundingClientRect();
    if (x < b.left + 30) board.scrollLeft -= 12; else if (x > b.right - 30) board.scrollLeft += 12;
    box = [...board.children].find(c => { const q = c.getBoundingClientRect(); return x >= q.left && x <= q.right; }) || box;
    [...board.children].forEach(c => c.classList.toggle('over', c === box && box !== drag.box));
  }
  const next = siblings(box).filter(z => z !== el).find(z => { const q = z.getBoundingClientRect(); return y < q.top + q.height / 2; });
  if (el.parentNode !== box || (next ? el.nextElementSibling !== next : siblings(box).pop() !== el)) box.insertBefore(el, next || null);
  drag.raf = requestAnimationFrame(dragMove);
}
function dragEnd(keep) {
  if (!drag) return;
  const { el, box, seq, on, raf } = drag, id = el.dataset.id, now = el.parentNode;
  cancelAnimationFrame(raf); drag = null; document.body.classList.remove('dragging');
  if (!on) return;
  addEventListener('click', stopClick, { capture: true, once: true }); setTimeout(() => removeEventListener('click', stopClick, true), 0);
  const changed = now !== box || siblings(now).map(x => x.dataset.id).join() !== seq;
  if (!keep || !changed) return render();
  if (now !== box) {
    const order = siblings(now).map(x => x.dataset.id), t = DATA.tasks.get(id), last = undos[undos.length - 1];
    setStage(t, now.dataset.stage); // vẽ lại bảng, nên xếp lại theo thứ tự đã nhớ
    const seq2 = order.map(k => DATA.tasks.get(k)), m = order.indexOf(id);
    if (seq2.length > 1) save(...C.reorder(seq2, m).map(([i, o]) => edited('tasks', seq2[i], { order: o })));
    joinSteps(last);
  } else saveOrder(now, id);
}
const stopClick = e => { e.preventDefault(); e.stopPropagation(); };
document.addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-drag]'), hold = e.target.closest('.grip');
  if (!el || drag || e.button || !(hold || (e.pointerType === 'mouse' && !e.target.closest('input,select,textarea,.hist')))) return;
  drag = { el, box: el.parentNode, seq: siblings(el.parentNode).map(x => x.dataset.id).join(), id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false };
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.on || Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 6) return;
  drag.on = true; drag.el.classList.add('lift'); document.body.classList.add('dragging'); getSelection().removeAllRanges(); dragMove();
});
document.addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.on) { drag.x = e.clientX; drag.y = e.clientY; cancelAnimationFrame(drag.raf); dragMove(); } // thả nhanh: vẫn tính vị trí cuối
  dragEnd(true);
});
document.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) dragEnd(false); });
document.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('[data-drag]')) e.preventDefault(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && drag) { dragEnd(false); return; }
  const g = e.target.closest && e.target.closest('.grip'), step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!g || !step) return;
  e.preventDefault();
  const el = g.closest('[data-drag]'), box = el.parentNode, all = siblings(box), to = all[all.indexOf(el) + step];
  if (!to) return;
  box.insertBefore(el, step < 0 ? to : to.nextSibling); saveOrder(box, el.dataset.id);
  const again = document.querySelector(`.grip[data-id="${CSS.escape(el.dataset.id)}"]`); if (again) again.focus();
});

/* ---------- Khởi động ---------- */
chan.onmessage = async () => { await loadAll(); softRender(); };
addEventListener('online', () => { drawSide(); queueSync(300); });
addEventListener('offline', drawSide);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { softRender(); queueSync(300); } });
setInterval(() => { if (!document.hidden) queueSync(0); }, 60000);
(async () => {
  db = await openDb(); await loadAll(); render(); queueSync(200);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})().catch(() => { $('#main').innerHTML = '<p class="err">Trình duyệt này không cho lưu dữ liệu trên máy. Tắt chế độ ẩn danh rồi mở lại.</p>'; });
