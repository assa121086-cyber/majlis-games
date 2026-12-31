// ألعاب المجلس الجماعية — موقع مستقل
// المزامنة: Supabase Realtime Broadcast + Presence. المضيف authoritative:
// حالة الغرفة عنده وتُبث عند كل تغيير برقم نسخة متزايد، واللاعبون يرسلون أفعالهم للمضيف.
// الإجابات والتصويتات تُحفظ عند المضيف ولا تُبث نصوصها قبل الكشف (عدّادات فقط).
(() => {
const D = window.MG_DATA;
const APP_VERSION = 'v83';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = s => String(s || '').trim().toLowerCase()
  .replace(/[\u064B-\u0652\u0670]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[^\u0600-\u06FFa-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const fmtPts = n => { const v = Math.round((Number(n) || 0) * 100) / 100; return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, '').replace(/\.$/, ''); };
const EMOJIS = ['🦁','🦊','🐼','🦉','🐸','🦄','🐙','🦋','🌟','🔥','⚽','🎮','🍉','🚀','🎨','🦜','🐬','🍓','🏀','👑'];
const metaIcon = kind => '<svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ({
  users:'<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.7-3 2.7-4.5 5.5-4.5S13.8 16 14.5 19"/><path d="M16 5.4a3.2 3.2 0 0 1 0 5.9M17.5 14.8c1.7.6 2.7 2 3.1 4.2"/>',
  clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  ban:'<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'
}[kind] || '') + '</svg>';
const TEAM_SUGGEST = ['الصقور','التمور','الذيب','الأسود','النجوم','الفرسان'];
const TEAM_EMOJI = ['🦅','🌴','🐺','🦁','⭐','🐎'];

const urlParams = new URLSearchParams(location.search);
const displayRequested = ['tv','display','spectator'].includes((urlParams.get('mode') || '').toLowerCase());
// جهاز العرض المستقل له هوية اتصال منفصلة تمامًا عن هوية اللاعب المحفوظة،
// حتى لو فُتح رابط التلفزيون من متصفح المضيف نفسه في تبويب آخر.
let myRole = displayRequested ? 'display' : 'player';
const ssGet=k=>{try{return sessionStorage.getItem(k)}catch(e){return null}};
const lsGet=k=>{try{return localStorage.getItem(k)}catch(e){return null}};
let displayId = ssGet('mg-display-id') || ('display-' + uid());
try { sessionStorage.setItem('mg-display-id', displayId); } catch (e) {}
const isSpectator = () => myRole === 'display';
let me = { id: lsGet('mg-id') || uid(), name: lsGet('mg-name') || '', emoji: lsGet('mg-emoji') || '🦁', avatar: lsGet('mg-avatar') || '', role: myRole, isSpectator: isSpectator() };
try { localStorage.setItem('mg-id', me.id); } catch (e) {}
let isHost = false, channel = null, sb = null, connected = false;
let shadowHost = null, hostSyncTimer = null, promoteTimer = null; // نسخة حالة كاملة عند المساعدين للترقية
const HOST_GRACE_MS = 12000; // مهلة سماح 12 ثانية قبل «برا الموقع»/«غير متصل»/الترقية
// مؤشر «داخل الموقع / برا الموقع»: Presence هي المصدر، والغياب لا يُوسم إلا
// بعد مهلة السماح كاملة حتى لا يومض عند اهتزاز الشبكة. القائمة والنقاط والأدوار
// تبقى محفوظة مهما طال الخروج المؤقت، وشاشة التلفزيون ليست لاعبًا أصلًا.
const absentSince = new Map(), absentTimers = new Map();
function playerInSite(p) {
  if (!p) return false;
  if (p.bot) return true; // الكمبيوتر دائمًا داخل الموقع
  if (p.id === me.id && !isSpectator()) return true;
  const present = ui._presentIds;
  if (present && present.has(p.id)) return true;
  const since = absentSince.get(p.id);
  if (since) return Date.now() - since < HOST_GRACE_MS;
  if (present) return p.online !== false; // لم نرَ غيابه بعد: لا وسم متسرع
  return p.online !== false;
}
function presenceGroups() {
  const inside = [], outside = [];
  (S ? S.players : []).forEach(p => (playerInSite(p) ? inside : outside).push(p));
  return { inside, outside };
}
function presenceBarHtml() {
  if (!S) return '';
  const { inside, outside } = presenceGroups();
  const list = ui.presenceOpen ? `<div class="presence-list" data-presence-list>
      <div class="presence-col"><h4><span class="dot"></span> داخل الموقع (<span class="num">${inside.length}</span>)</h4>
        ${inside.map(p => `<div class="presence-name">${playerAvatarHtml(p,'presence-avatar')} ${esc(p.name)}${botBadge(p)}${p.id === S.hostId ? ' 👑' : (coHostIds().includes(p.id) ? ' 🛡️' : '')}</div>`).join('') || '<div class="muted small">لا أحد</div>'}</div>
      <div class="presence-col"><h4><span class="dot off"></span> برا الموقع (<span class="num">${outside.length}</span>)</h4>
        ${outside.map(p => `<div class="presence-name out-name">${playerAvatarHtml(p,'presence-avatar')} ${esc(p.name)} <span class="badge out-badge">برا</span></div>`).join('') || '<div class="muted small">الكل داخل 🎉</div>'}</div>
    </div>` : '';
  return `<span class="presence-wrap"><button type="button" class="presence-bar" data-presence-bar onclick="MG.togglePresence()" aria-expanded="${!!ui.presenceOpen}" aria-label="مؤشر التواجد: داخل الموقع ${inside.length}، برا الموقع ${outside.length}">
    <span class="presence-side"><span class="dot"></span> داخل <b class="num" data-presence-in>${inside.length}</b></span>
    <span class="presence-sep">·</span>
    <span class="presence-side"><span class="dot ${outside.length ? 'off' : 'grey'}"></span> برا <b class="num" data-presence-out>${outside.length}</b></span>
    <span class="presence-chev">${ui.presenceOpen ? '▲' : '▼'}</span></button>${list}</span>`;
}
function updatePresenceDom() {
  if (!S) return;
  const { inside, outside } = presenceGroups();
  const a = document.querySelector('[data-presence-in]'), b = document.querySelector('[data-presence-out]');
  if (a) a.textContent = inside.length;
  if (b) b.textContent = outside.length;
  S.players.forEach(p => {
    const inn = playerInSite(p);
    document.querySelectorAll('[data-player-dot="' + p.id + '"]').forEach(d => d.classList.toggle('off', !inn));
    document.querySelectorAll('[data-player-row="' + p.id + '"],[data-lb-row="' + p.id + '"]').forEach(r => r.classList.toggle('out-player', !inn));
    document.querySelectorAll('[data-out-badge="' + p.id + '"]').forEach(x => { x.hidden = inn; });
  });
}
// تتبع الحضور مع مهلة السماح: العودة فورية، والغياب يُوسم بعد 12 ثانية فقط.
// يعيد true إن تغيّرت حالة online عند المضيف (عودة لاعب) وتحتاج بثًا.
function notePresence(present) {
  ui._presentIds = present;
  let hostChanged = false;
  present.forEach(id => {
    absentSince.delete(id);
    if (absentTimers.has(id)) { clearTimeout(absentTimers.get(id)); absentTimers.delete(id); }
  });
  if (!S) return false;
  S.players.forEach(p => {
    if (p.bot) { if (isHost && p.online === false) { p.online = true; hostChanged = true; } return; } // لا حضور حقيقي له فلا يُوسم غائبًا
    if (present.has(p.id) || p.id === me.id) {
      if (isHost && p.online === false) { p.online = true; hostChanged = true; }
      return;
    }
    if (absentSince.has(p.id)) return;
    absentSince.set(p.id, Date.now());
    absentTimers.set(p.id, setTimeout(() => {
      absentTimers.delete(p.id);
      if (ui._presentIds && ui._presentIds.has(p.id)) return; // عاد قبل انتهاء المهلة
      if (isHost && S && p.online !== false) {
        p.online = false; // الآن فقط يخرج من الجاهزين/اكتمال الجولة، دون حذف اسمه أو نقاطه
        if (!maybeCompleteRound()) pushState();
      } else if (ui.presenceOpen) render();
      else updatePresenceDom();
    }, HOST_GRACE_MS + 60));
  });
  return hostChanged;
}
let connShown = false, connGraceTimer = null, channelKey = ''; // مؤشر الاتصال المعروض (مهلة قبل «إعادة اتصال»)
let S = null;               // الحالة العامة المبثوثة
let H = null;               // أسرار المضيف فقط (لا تُبث)
let priv = {};              // رسائل خاصة وصلتني (كلمة سرية إلخ)
// كلمة صاحب الدور: قد تصل حزمتها قبل حالة الجولة نفسها (سباق بث) فتُخزّن مؤقتًا
// برقم جولتها وتُطبّق عند وصول الحالة المطابقة، بدل أن تُمسح كبقايا جولة سابقة.
let privPendingWord = null;
let privPendingCard = null; // بطاقة «برا السالفة» سبقت حالة جولتها (أو من مضيف بنسخة أقدم)
let secretAckSent = '';     // إقرار وصول السرّ يُرسل مرة واحدة لكل جولة
let cardReq = { roundId: '', attempts: 0, timer: null };
const seenRoundIds = new Set(); // جولات عرفناها: حزمها المتأخرة تُتجاهل لا تُخزّن
let wordReq = { roundId: '', attempts: 0, timer: null };
let hostOfflineTimer = null;
let ui = { screen: 'home', mode: 'create', code: new URLSearchParams(location.search).get('room') || '',
  filter: 'all', tv: displayRequested, muted: lsGet('mg-muted') === '1', draft: '', draftKey: '',
  briefFor: null, hideBrief: false, catFilter: 'all', catSearch: '', boardCfg: null, joinError: '', waiting: false,
  familyMode: lsGet('mg-family') === '1', showHistory: false, showPlayed: false, customOpen: false, lastFxId: 0,
  moreOpen: false, emojiOpen: false, drawInfoOpen: false, season: 'all', homeFilter: 'all', showQr: null, presenceOpen: false, reactOpen: false, codeShownFor: '',
  identityOpen: false, homeGamesOpen: false, homePreview: null, homeDailyOpen: false,
  gameSearch: '', focusMode: lsGet('mg-focus') === '1', seasonOff: lsGet('mg-season-off') === '1', navTab: 'lobby',
  gamesView: lsGet('mg-games-view') === 'list' ? 'list' : 'grid',
  theme: ['majlis','oled','derby'].includes(lsGet('mg-theme')) ? lsGet('mg-theme') : (displayRequested ? 'oled' : 'majlis'), tourneyGames: 3, cardTarget: '', showScoreDetail: false,
  lettersCatDraft: '', botLevel: ['easy','medium','hard'].includes(lsGet('mg-bot-level')) ? lsGet('mg-bot-level') : 'medium',
  galleryOpen: false, reportOpen: false, reportText: '', reportGame: '',
  authOpen: false, authTab: 'login', authEmail: '', authPassword: '', authName: '', authShowPass: false, authMsg: '', authBusy: false };
// كاش تحليل localStorage: قراءة النص رخيصة، والتحليل المتكرر (سجل/حزم/نسخة مضيف)
// عند كل إعادة رسم كان يثقل الخيط الرئيسي. يُبطَل تلقائيًا بتغيّر النص الخام.
const _lsCache = {};
function cachedParse(key, fallback) {
  let raw = null; try { raw = localStorage.getItem(key); } catch (e) {}
  const hit = _lsCache[key];
  if (hit && hit.raw === raw) return hit.val;
  let val = fallback;
  try { val = raw == null ? fallback : JSON.parse(raw); } catch (e) { val = fallback; }
  _lsCache[key] = { raw, val };
  return val;
}
let clockOffset = 0; // فرق ساعة المضيف عن هذا الجهاز لحساب المؤقت من endsAt
let curCode = '', intentionalLeave = false, reconnectTimer = null, reconnectDelay = 800, lastBackupAt = 0, connGen = 0;
let drawCtx = null, drawState = { color: '#111827', size: 5, strokes: [], drawing: false, lastSent: 0,
  key: '', nextStroke: 1, batchSeq: 0, cur: null, flushTimer: null, version: 0 };
// مخزن ضربات المخمّنين/شاشة العرض (مرجع ثابت): يُرسم منه فقط عند ضربات جديدة أو
// لقطة أو تغيّر جولة — تحديثات المؤقت/الحضور لا تمسحه ولا تعيد رسمه.
const drawRemote = { key: '', seq: 0, strokes: new Map(), img: '', dirty: true, lastSyncReq: 0 };
const DRAW_W = 640, DRAW_H = 480; // نسبة 4/3
const flatPts = pts => pts.flatMap(p => p ? [Math.round(p.x), Math.round(p.y)] : [-1, -1]); // الثقوب محفوظة
const unflatPts = p => { const out = []; for (let i = 0; i + 1 < (p || []).length; i += 2) out.push(p[i] < 0 ? null : { x: p[i], y: p[i + 1] }); return out; };
const compactStroke = st => ({ i: st.id, c: st.color, s: st.size, p: flatPts(st.pts) });
const expandStroke = cs => ({ id: cs.i, color: cs.c || '#111827', size: cs.s || 5, pts: unflatPts(cs.p), sent: (cs.p || []).length / 2 });
function applyBatchToStroke(st, batch) {
  // دمج نقاط دفعة عند إزاحتها: دفعة مفقودة لا تفسد ما بعدها، ولقطة لاحقة تسد الفجوة
  const pts = unflatPts(batch.pts), off = batch.off || 0;
  pts.forEach((pt, i) => { st.pts[off + i] = pt; });
  // لا ضغط: فجوة دفعة مفقودة تبقى ثقبًا حتى تسدها دفعة متأخرة/لقطة
  if (batch.color) st.color = batch.color;
  if (batch.size) st.size = batch.size;
  return st;
}
function resetDrawLocal(key) {
  clearTimeout(drawState.flushTimer); drawState.flushTimer = null;
  drawState.key = key || ''; drawState.strokes = []; drawState.cur = null;
  drawState.nextStroke = 1; drawState.batchSeq = 0; drawState.drawing = false; drawState.version++;
}
function ensureDrawRemoteKey(key) {
  if (key && drawRemote.key !== key) {
    drawRemote.key = key; drawRemote.seq = 0; drawRemote.strokes = new Map(); drawRemote.img = ''; drawRemote.dirty = true;
  }
}
function currentDrawGame() {
  return (S && S.phase === 'game' && S.game && S.game.mech === 'draw') ? S.game : null;
}
function requestDrawSnapshot(force) {
  const g = currentDrawGame(); if (!g || !g.drawKey) return;
  const now = Date.now();
  if (!force && now - drawRemote.lastSyncReq < 1200) return; // مهلة مزامنة هادئة
  drawRemote.lastSyncReq = now;
  sendAct('draw-sync', { key: g.drawKey, haveSeq: drawRemote.seq });
}
function paintStrokes(ctx, strokes, w, h) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  strokes.forEach(st => drawStroke(ctx, st));
}
function paintDrawView() {
  const cv = document.getElementById('draw-view-canvas'); if (!cv) return;
  const g = currentDrawGame();
  if (g && g.drawKey) ensureDrawRemoteKey(g.drawKey);
  const img = drawRemote.img || (g && g.img) || '';
  const paintKey = drawRemote.key + ':' + drawRemote.seq + ':' + drawRemote.strokes.size + ':' + (img ? img.length : 0);
  const hint = document.getElementById('draw-wait-hint');
  if (hint) hint.hidden = !!(drawRemote.strokes.size || img);
  if (cv._mgPainted === paintKey && !drawRemote.dirty) return;
  cv._mgPainted = paintKey; drawRemote.dirty = false;
  const ctx = cv.getContext('2d'); if (!ctx) return;
  if (drawRemote.strokes.size) { paintStrokes(ctx, [...drawRemote.strokes.values()], cv.width, cv.height); return; }
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  if (img) { // لقطة صورة احتياطية (استئناف/جولة قديمة) حتى تصل الضربات
    const im = new Image();
    im.onload = () => { if (cv._mgPainted === paintKey && !drawRemote.strokes.size) ctx.drawImage(im, 0, 0, cv.width, cv.height); };
    im.src = img;
  }
}
function applyDrawEvent(payload) {
  if (!payload) return;
  if (payload.to && payload.to !== '*' && payload.to !== me.id && payload.to !== displayId) return;
  const g = currentDrawGame();
  if (payload.key) ensureDrawRemoteKey(payload.key);
  if (payload.kind === 'snapshot') {
    if (payload.key === drawRemote.key && (payload.seq || 0) < drawRemote.seq && drawRemote.strokes.size) return; // لقطة قديمة
    drawRemote.strokes = new Map((payload.strokes || []).map(cs => [cs.i, expandStroke(cs)]));
    drawRemote.seq = payload.seq || 0;
    if (payload.img) drawRemote.img = payload.img;
    drawRemote.dirty = true;
    // رسّام حدّث صفحته: يستعيد ضرباته من اللقطة ليكمل/يتراجع، وإن عنده ضربات محلية لا تُستبدل
    if (g && g.actorId === me.id && !drawState.strokes.length && drawRemote.strokes.size) {
      drawState.key = payload.key;
      drawState.strokes = [...drawRemote.strokes.values()];
      drawState.version++;
      render(); return;
    }
  } else if (payload.kind === 'batch' && payload.batch) {
    const b = payload.batch;
    let st = drawRemote.strokes.get(b.strokeId);
    if (!st) { st = { id: b.strokeId, color: b.color, size: b.size, pts: [] }; drawRemote.strokes.set(b.strokeId, st); }
    applyBatchToStroke(st, b);
    drawRemote.seq = Math.max(drawRemote.seq, payload.seq || 0);
    drawRemote.dirty = true;
  } else if (payload.kind === 'op') {
    if (payload.op === 'clear') drawRemote.strokes.clear();
    else if (payload.op === 'undo') {
      if (payload.strokeId != null) drawRemote.strokes.delete(payload.strokeId);
      else { const ks = [...drawRemote.strokes.keys()]; if (ks.length) drawRemote.strokes.delete(ks[ks.length - 1]); }
    }
    drawRemote.seq = Math.max(drawRemote.seq, payload.seq || 0);
    drawRemote.dirty = true;
  } else if (payload.kind === 'img') {
    if (payload.img) drawRemote.img = payload.img;
    drawRemote.dirty = true;
  } else return;
  // رسم مباشر على الكانفاس دون إعادة رسم الشاشة: الكتابة والكيبورد لا يتأثران
  if (document.getElementById('draw-view-canvas')) paintDrawView();
  else if (g && !(g.actorId === me.id)) render();
}
function broadcastDraw(payload) {
  if (channel && connected) channel.send({ type: 'broadcast', event: 'draw', payload });
}
function hostDrawStore() {
  const g = currentDrawGame(); if (!g) return null;
  if (!H.drawSync || H.drawSync.key !== (g.drawKey || '')) {
    H.drawSync = { key: g.drawKey || '', strokes: [], seq: g.drawSeq || 0, seen: {}, img: g.img || '' };
  }
  return H.drawSync;
}
function hostDrawSnapshot(to) {
  const g = currentDrawGame(); if (!g || !isHost) return;
  const store = hostDrawStore();
  const payload = { kind: 'snapshot', to: to || '*', key: g.drawKey || store.key,
    seq: store.seq, strokes: store.strokes, img: g.img || store.img || '' };
  if (payload.to === me.id) applyDrawEvent(payload);
  else broadcastDraw(payload);
}
function hostApplyDrawBatch(from, data) {
  const g = currentDrawGame();
  if (!g || from !== g.actorId || !data || (g.drawKey && data.key !== g.drawKey)) return;
  const store = hostDrawStore();
  const seenKey = data.strokeId + ':' + data.batch;
  if (store.seen[seenKey]) return; // دفعة مكررة
  store.seen[seenKey] = 1;
  let cs = store.strokes.find(x => x.i === data.strokeId);
  if (!cs) { cs = { i: data.strokeId, c: data.color, s: data.size, p: [] }; store.strokes.push(cs); }
  const st = expandStroke(cs); applyBatchToStroke(st, data);
  Object.assign(cs, compactStroke(st));
  store.seq++; g.drawSeq = store.seq;
  const payload = { kind: 'batch', key: g.drawKey, seq: store.seq, batch: data };
  if (g.actorId !== me.id) applyDrawEvent(payload); // المضيف المخمّن يرسم فورًا دون انتظار بثه
  broadcastDraw(payload);
  saveHostBackup(); scheduleHostSync();
}
function hostApplyDrawOp(from, data) {
  const g = currentDrawGame();
  if (!g || from !== g.actorId || !data || (g.drawKey && data.key !== g.drawKey)) return;
  const store = hostDrawStore();
  if (data.op === 'clear') store.strokes = [];
  else if (data.op === 'undo') {
    if (data.strokeId != null) store.strokes = store.strokes.filter(x => x.i !== data.strokeId);
    else store.strokes.pop();
  } else return;
  store.seq++; g.drawSeq = store.seq;
  const payload = { kind: 'op', key: g.drawKey, seq: store.seq, op: data.op, strokeId: data.strokeId };
  if (g.actorId !== me.id) applyDrawEvent(payload);
  broadcastDraw(payload);
  saveHostBackup();
}
let lastViewKey = '', lastPhaseKey = ''; // لتتبع دخول لوحة الأسئلة/العودة إليها وإعادة التمرير للأعلى
// كتابة الجوال (iOS Safari): نص الإجابة حالة محلية في عقدة الحقل نفسها؛
// تحديثات Realtime/المؤقت لا تعيد رسمها ولا تسحب تركيزها ولا تقفز بالتمرير.
const ANSWER_FIELDS = new Set(['ans-in', 'board-ans', 'guess-in', 'clue-in']);
// AnswerInputBar موحّد لكل ألعاب الكتابة/التخمين: النص حالة محلية خاصة بالمكوّن
// فقط، لا يرتبط بحالة الصفحة أو المؤقت أو Realtime أثناء الكتابة، وعقدته
// المركّزة ثابتة فلا إعادة رسم عند timer ticks أو تحديثات الحضور/المتصلين.
const answerLocal = { ctx: '', values: {}, sent: {}, sentTimers: {}, inFlight: new Map(), lastKey: {}, pending: {} };
// «اسم حيوان جماد»: حقول معزولة بحالة محلية لكل فئة — المؤقت/Realtime لا يعيدان
// رسمها ولا يسرقان تركيزها، والإجابات عند المضيف فقط حتى مرحلة التصحيح.
const LETTER_POOL = 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'.split('');
const LETTER_HARD = ['ظ','ذ','ث','ض','خ','ط','غ','ز'];
const LETTER_CATS_DEFAULT = ['إنسان / اسم','حيوان','نبات','جماد','بلاد'];
const LETTER_CATS_OPTIONAL = ['فعل','أكلة','لون']; // v77: فئات اختيارية بقواميسها، الافتراضي كما هو
const LETTER_NAMES = { 'ا':'الألف','ب':'الباء','ت':'التاء','ث':'الثاء','ج':'الجيم','ح':'الحاء','خ':'الخاء','د':'الدال','ذ':'الذال','ر':'الراء','ز':'الزاي','س':'السين','ش':'الشين','ص':'الصاد','ض':'الضاد','ط':'الطاء','ظ':'الظاء','ع':'العين','غ':'الغين','ف':'الفاء','ق':'القاف','ك':'الكاف','ل':'اللام','م':'الميم','ن':'النون','ه':'الهاء','و':'الواو','ي':'الياء' };
const letterName = l => LETTER_NAMES[l] || l;
const LETTER_CAT_META = {
  name:{ icon:'👤', label:'إنسان', hint:l=>'حاول تفكر في اسم إنسان يبدأ بحرف '+letterName(l) },
  animal:{ icon:'🐴', label:'حيوان', hint:l=>'اذكر حيوان يبدأ بحرف '+letterName(l) },
  plant:{ icon:'🌿', label:'نبات', hint:l=>'اذكر نبات يبدأ بحرف '+letterName(l) },
  object:{ icon:'📦', label:'جماد', hint:l=>'اذكر شيء في غرفتك يبدأ بحرف '+letterName(l) },
  place:{ icon:'🚩', label:'بلاد', hint:l=>'اكتب اسم بلد يبدأ بحرف '+letterName(l) },
  verb:{ icon:'🏃', label:'فعل', hint:l=>'اكتب فعل يبدأ بحرف '+letterName(l) },
  food:{ icon:'🍽️', label:'أكلة', hint:l=>'اذكر أكلة تبدأ بحرف '+letterName(l) },
  color:{ icon:'🌈', label:'لون', hint:l=>'اكتب أي لون يخطر في بالك يبدأ بحرف '+letterName(l) },
};
const LETTER_CAT_IDS_ALL = ['name','animal','plant','object','place','verb','food','color'];
const lettersLocal = { ctx: '', values: {}, autoSentCtx: '', sentCtx: '', isLocked: false, lockedRoundId: '', stopBanner: null, flushedRoundId: '', activeIdx: 0, navGuardAt: 0 };
function lettersCfg() {
  if (!S) return { dur: 60, stop: false, cats: [...LETTER_CATS_DEFAULT], excludeHard: true };
  if (!S.lettersCfg) S.lettersCfg = { dur: 60, stop: false, cats: [...LETTER_CATS_DEFAULT], excludeHard: true };
  if (!Array.isArray(S.lettersCfg.cats) || !S.lettersCfg.cats.length) S.lettersCfg.cats = [...LETTER_CATS_DEFAULT];
  if (!Array.isArray(S.lettersUsed)) S.lettersUsed = [];
  return S.lettersCfg;
}
function normLetters(s) {
  return norm(s).replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ـ/g, '');
}
// مفتاح مقارنة: تطبيع عربي + تجاهل «ال» التعريف (للحرف الأول والتكرار معًا)
function lettersKey(s) {
  // لكل كلمة: تطبيع الهمزات/التاء المربوطة/الألف المقصورة ثم إزالة «ال» التعريف،
  // فيتساوى «النمر» و«نمر» و«الأرنب» و«أرنب» في فحص الحرف وكشف التكرار معًا.
  return normLetters(s).split(' ').filter(Boolean).map(w =>
    (w.startsWith('ال') && w.length >= 3 && w !== 'الله') ? w.slice(2) : w).join('');
}
function lettersValid(text, letter) {
  const k = lettersKey(text);
  return k.length >= 2 && k[0] === normLetters(letter)[0];
}
// تكرار عبثي: نفس الحرف ٣+ مرات متتالية، أو كلمة من حرف/حرفين مكررين (اااا، اباباب)
function lettersNonsense(text) {
  const k = lettersKey(text);
  if (/(.)\1{2,}/.test(k)) return true;
  if (k.length >= 4 && new Set(k).size === 1) return true;
  if (k.length >= 6 && k.slice(0, 2).repeat(3) === k.slice(0, 6)) return true;
  return false;
}
// قبول مبدئي لستوب: حرف الجولة (بتوحيد الهمزات) + حرفان على الأقل + بلا عبث.
// المجهولة قاموسيًا مقبولة مبدئيًا وتذهب لتصويت اللاعبين في المراجعة.
function lettersPrelim(text, letter) {
  return lettersValid(text, letter) && !lettersNonsense(text);
}
// تصحيح تلقائي «اسم حيوان جماد» (v62): قواميس الفئات الافتراضية في data.js.
// معروفة في فئتها = صح، معروفة من غير فئتها/شاطحة = غلط،
// وغير المعروفة لا تُحسم حتى يقرر المضيف (pending).
const LETTER_CAT_IDS = { 'إنسان / اسم':'name', 'حيوان':'animal', 'نبات':'plant', 'جماد':'object', 'بلاد':'place', 'فعل':'verb', 'أكلة':'food', 'لون':'color' };
const LETTER_CAT_LABELS = { name:'اسم', animal:'حيوان', plant:'نبات', object:'جماد', place:'بلاد', verb:'فعل', food:'أكلة', color:'لون' };
function lettersCatId(cat) {
  if (LETTER_CAT_IDS[cat]) return LETTER_CAT_IDS[cat];
  const c = normLetters(cat);
  if (/^(انسان|اسم|شخص)/.test(c)) return 'name';
  if (/^(حيوان|طير|طيور)/.test(c)) return 'animal';
  if (/^(نبات|شجر|فاكهه|خضار)/.test(c)) return 'plant';
  if (/^(جماد|شي|اشياء)/.test(c)) return 'object';
  if (/^(بلاد|دوله|دول|مدينه|مدن)/.test(c)) return 'place';
  if (/^(فعل|افعال)/.test(c)) return 'verb';
  if (/^(اكله|طعام|اكل|ماكولات|طبخه)/.test(c)) return 'food';
  if (/^(لون|الوان)/.test(c)) return 'color';
  return null; // فئة مخصصة: مراجعة مضيف
}
function lettersVariants(k) {
  const out = new Set([k]);
  if (!k) return out;
  for (const suf of ['يات','ات','ون','ين','ان','يه']) if (k.endsWith(suf) && k.length - suf.length >= 3) out.add(k.slice(0, -suf.length));
  if (k.endsWith('ه') && k.length >= 4) out.add(k.slice(0, -1));
  if (k.endsWith('ي') && k.length >= 5) out.add(k.slice(0, -1));
  out.add(k + 'ه'); out.add(k + 'ات');
  return out;
}
let _lettersDictSets = null;
function lettersDictSets() {
  if (_lettersDictSets) return _lettersDictSets;
  const dict = (D && D.LETTER_DICT) || {};
  _lettersDictSets = {};
  for (const id of [...LETTER_CAT_IDS_ALL,'other']) {
    const set = new Set();
    String(dict[id] || '').split(/\s+/).filter(Boolean).forEach(w => {
      const k = lettersKey(w);
      if (k) lettersVariants(k).forEach(v => set.add(v));
    });
    _lettersDictSets[id] = set;
  }
  return _lettersDictSets;
}
function lettersInDict(set, text) {
  if (!set || !set.size) return false;
  const words = normLetters(text).split(' ').filter(Boolean);
  const keys = [lettersKey(text)];
  if (words.length > 1) keys.push(lettersKey(words[0])); // «أسد البحر»/«أحمد محمد»
  return keys.some(k => [...lettersVariants(k)].some(v => set.has(v)));
}
function lettersJudgeWord(text, cat, letter) {
  const clean = String(text || '').trim();
  if (!clean) return { verdict:'empty', accepted:false, pending:false, reason:'فارغة' };
  if (!lettersValid(clean, letter)) return { verdict:'bad-letter', accepted:false, pending:false, reason:'حرف غلط أو قصيرة' };
  if (lettersNonsense(clean)) return { verdict:'nonsense', accepted:false, pending:false, reason:'❌ تكرار عبثي' };
  const catId = lettersCatId(cat);
  if (!catId) return { verdict:'custom', accepted:false, pending:true, reason:'❓ تصويت اللاعبين' };
  const sets = lettersDictSets();
  if (lettersInDict(sets[catId], clean)) return { verdict:'known', accepted:true, pending:false, reason:'✅ معروفة' };
  for (const id of LETTER_CAT_IDS_ALL) {
    if (id !== catId && lettersInDict(sets[id], clean))
      return { verdict:'wrong-cat', accepted:false, pending:false, reason:'❌ مو من الفئة — هذي ' + LETTER_CAT_LABELS[id] };
  }
  if (lettersInDict(sets.other, clean)) return { verdict:'wrong-cat', accepted:false, pending:false, reason:'❌ مو من الفئة' };
  return { verdict:'unknown', accepted:false, pending:true, reason:'❓ تصويت اللاعبين' };
}
// v77 «مساعدة · 10»: مثال صحيح من قاموس الفئة والحرف، مرة لكل فئة بالجولة،
// ويُخصم 10 من نقاط جولة اللاعب (لا تحت الصفر) عند المضيف وحده.
function lettersHelpExample(cat, letter) {
  const id = lettersCatId(cat); if (!id) return '';
  const pool = String(((D && D.LETTER_DICT) || {})[id] || '').split(/\s+/)
    .filter(w => w && lettersValid(w, letter));
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : '';
}
function lettersHelpCount(g, pid) {
  const used = (g && g.helpUsed && g.helpUsed[pid]) || [];
  return Array.isArray(used) ? used.length : 0;
}
function myLettersHelp(g) {
  const d = priv['letters-help'];
  return (d && g && d.roundId === (g.roundId || '') && d.items) ? d.items : {};
}
function lettersPendingCount(g) {
  return ((g && g.judge && g.judge.entries) || []).filter(e => e.pending).length;
}
// «ممنوع الحرف»: قرعة تلقائية تستبعد الحروف النادرة/الصعبة ظ ذ ث ض غ،
// واليدوي يقدر يختار أي حرف. التطبيع يوحد الهمزات وة/ه وى/ي ويزيل التشكيل.
const TRAP_RARE = ['ظ','ذ','ث','ض','غ'];
const spotLocal = { ctx: '', values: ['', '', ''], lieIndex: null, sentCtx: '' };
function letterTrapCfg() {
  if (!S) return { mode: 'auto', letter: 'م', dur: 20 };
  if (!S.letterTrapCfg) S.letterTrapCfg = { mode: 'auto', letter: 'م', dur: 20 };
  if (!['auto','manual'].includes(S.letterTrapCfg.mode)) S.letterTrapCfg.mode = 'auto';
  if (!LETTER_POOL.includes(S.letterTrapCfg.letter)) S.letterTrapCfg.letter = 'م';
  if (![15,20,30].includes(Number(S.letterTrapCfg.dur))) S.letterTrapCfg.dur = 20;
  return S.letterTrapCfg;
}
function spotLieCfg() {
  if (!S) return { domain: 'self', writeDur: 60, voteDur: 30 };
  if (!S.spotLieCfg) S.spotLieCfg = { domain: 'self', writeDur: 60, voteDur: 30 };
  if (!(D.SPOTLIE_DOMAINS || []).some(d => d.id === S.spotLieCfg.domain)) S.spotLieCfg.domain = 'self';
  if (![45,60,90].includes(Number(S.spotLieCfg.writeDur))) S.spotLieCfg.writeDur = 60;
  if (![20,30,45].includes(Number(S.spotLieCfg.voteDur))) S.spotLieCfg.voteDur = 30;
  return S.spotLieCfg;
}
const spotDomain = id => (D.SPOTLIE_DOMAINS || []).find(d => d.id === id) || (D.SPOTLIE_DOMAINS || [])[0] ||
  { id: 'self', title: 'عن النفس', hint: 'اكتب حقيقتين وفبركة عن نفسك', example: '' };
const trapNorm = text => normLetters(text).replace(/[^\u0600-\u06FFa-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
// «العدّاد العكسي»: مؤقت لكل صاحب دور، عقوبة انفجار خروج أو خصم يحدده المضيف.
// «نفس التفكير»: فئة تختار بنك الأسئلة فعلًا، ومدة كتابة سرية.
function hotPotatoCfg() {
  if (!S) return { dur: 10, penalty: 'out', points: 3 };
  if (!S.hotPotatoCfg) S.hotPotatoCfg = { dur: 10, penalty: 'out', points: 3 };
  if (![10,15,20].includes(Number(S.hotPotatoCfg.dur))) S.hotPotatoCfg.dur = 10;
  if (!['out','points'].includes(S.hotPotatoCfg.penalty)) S.hotPotatoCfg.penalty = 'out';
  if (![2,3,5].includes(Number(S.hotPotatoCfg.points))) S.hotPotatoCfg.points = 3;
  return S.hotPotatoCfg;
}
function hiveMindCfg() {
  if (!S) return { cat: 'misc', dur: 30 };
  if (!S.hiveMindCfg) S.hiveMindCfg = { cat: 'misc', dur: 30 };
  if (!(D.HIVEMIND_CATS || []).some(c => c.id === S.hiveMindCfg.cat)) S.hiveMindCfg.cat = 'misc';
  if (![20,30,45].includes(Number(S.hiveMindCfg.dur))) S.hiveMindCfg.dur = 30;
  return S.hiveMindCfg;
}
function photoGuessCfg() {
  if (!S) return { cat: 'random', dur: 30 };
  if (!S.photoGuessCfg) S.photoGuessCfg = { cat: 'random', dur: 30 };
  if (!(D.PHOTO_CATS || []).some(c => c.id === S.photoGuessCfg.cat)) S.photoGuessCfg.cat = 'random';
  if (![20,30,45].includes(Number(S.photoGuessCfg.dur))) S.photoGuessCfg.dur = 30;
  return S.photoGuessCfg;
}
const photoCat = id => (D.PHOTO_CATS || []).find(c => c.id === id) || { id: 'random', title: 'عشوائي', icon: '🎲' };
const photoPool = catId => (D.PHOTO_BANK || []).filter(p => catId === 'random' || p.cat === catId);
const hiveCat = id => (D.HIVEMIND_CATS || []).find(c => c.id === id) || (D.HIVEMIND_CATS || [])[3] ||
  { id: 'misc', title: 'منوع', prompts: [] };
// مفتاح تطابق عربي: تطبيع كامل + إزالة «ال» من كل كلمة (القهوة = قهوة، الأسد = أسد)
const hiveKey = text => trapNorm(text).split(' ').filter(Boolean).map(w =>
  (w.startsWith('ال') && w.length >= 3 && w !== 'الله') ? w.slice(2) : w).join(' ');

// ===== v65: بنوك فئات «العدّاد العكسي» و«تحدي 5 ثواني» =====
// إجابة من الفئة تُقبل، الشاطحة/غير المعروفة تُرفض دون تمرير/نقاط.
const CAT_BANKS = [
 [/حلوى|حلويات|أكلة حلوة|اكلة حلوة/, 'سنكرس مارس تويكس كيتكات جالكسي كيندر نوتيلا كنافة بقلاوة قطايف لقيمات بسبوسة مهلبية كاسترد جيلي كيك كوكيز براونيز دونات تشيزكيك تيراميسو معمول كليجا حنيني عصيدة مصابيب لقيمات زلابية عوامة مشبك هريسة نمورة زنودالست وربات شعيبيات بلح الشام صوابع زينب أم علي رز بالحليب سحلب بوظة آيسكريم ايسكريم شوكولاتة شوكولاته حلوى مصاص علكة تمر سكري خلاص عجوة صفري عنبرة شيشي برحي روثانة مكتومي خضري سكريات توفي كراميل مارشميلو جيلاتين حلقوم راحة نوجا فادج ماكرون إكلير كرواسون بانكيك وافل كريب بسبوسة بالقشطة كنافة نابلسية عيش السرايا ليالي لبنان محلبيه قشطلية مفروكة حلاوة الجبن شعيرية بالحليب ساقو خبيصة رنجينة تمرية معمول تمر غريبة بيتيفور سابليه بسكويت ويفر أوريو لوتس رافايلو فيريرو هيرشي مالتيزرز إم آند إمز سكيتلز هاريبو'],
 [/أكلات شعبية|أكلة شعبية|اكلات شعبية/, 'كبسة مندي مظبي حنيذ مدفون مضغوط جريش قرصان مرقوق مطازيز سليق كباب مشاوي شاورما فلافل فول حمص متبل تبولة فتوش ورق عنب محشي مسقعة ملوخية بامية فاصوليا عدس شوربة هريس ثريد عريكة معصوب فتة مطبق سمبوسة لقيمات حنيني كليجا معمول عصيدة مصابيب خبز تنور تميس فول مدمس شكشوكة بيض مقلي كبده مقلقل لحم حاشي دجاج مشوي سمك مقلي ربيان صيادية برياني بخاري كابلي أوزي منسف مسخن مقلوبة دولمة كبة برغل مجدرة فريكة كشري طعمية بصارة فسيخ رنجة'],
 [/مدن سعودية|مدينة سعودية/, 'الرياض جدة مكة المدينة الدمام الخبر الظهران الطائف تبوك بريدة عنيزة حائل أبها جازان نجران الباحة سكاكا عرعر القريات الجوف ينبع رابغ الليث القنفذة محايل بيشة خميس مشيط أحد رفيدة سراة عبيدة النماص بلجرشي المخواة قلوة شقراء المجمعة الزلفي الرس البكيرية المذنب البدائع عفيف الدوادمي القويعية حفر الباطن الجبيل القطيف سيهات صفوى بقيق النعيرية الخفجي رفحاء طريف تيماء العلا خيبر بدر رنية تربة الخرمة أملج الوجه ضباء حقل بقعاء الغزالة موقق سميراء الدرب صبيا أبو عريش صامطة فرسان شرورة وادي الدواسر السليل الأفلاج حوطة بني تميم الخرج الدلم المزاحمية ضرما رماح ثادق حريملاء'],
 [/مدن على البحر|مدينة عربية|مدن عربية/, 'جدة الدمام الخبر الجبيل ينبع جازان العقبة بيروت طرابلس صيدا صور اللاذقية طرطوس الإسكندرية بورسعيد السويس الغردقة الدوحة دبي أبوظبي الشارقة المنامة المحرق مسقط صلالة صحار غزة يافا حيفا عكا القدس نابلس الخليل رام الله عدن الحديدة المكلا بنغازي مصراتة طنجة أغادير الصويرة نواكشوط الخرطوم بورتسودان الرياض القاهرة بغداد دمشق حلب حمص عمان إربد الزرقاء الكويت المنامة مسقط صنعاء تعز الجزائر وهران قسنطينة تونس صفاقس الرباط الدار البيضاء مراكش فاس مكناس وجدة القنيطرة تطوان'],
 [/حيوان/, null, 'animal'],
 [/اسم ولد|اسم بنت|أسماء/, null, 'name'],
 [/ألوان قوس قزح/, 'أحمر برتقالي أصفر أخضر أزرق نيلي بنفسجي'],
 [/لون/, 'أحمر أزرق أخضر أصفر برتقالي بنفسجي وردي بني أسود أبيض رمادي ذهبي فضي بيج كحلي سماوي فيروزي عنابي زيتوني خردلي ليلكي مرجاني خوخي نعناعي لافندر أرجواني قرمزي زمردي ياقوتي عاجي كريمي فحمي رصاصي نحاسي برونزي'],
 [/فاكهة|فواكه/, 'تفاح موز برتقال عنب بطيخ شمام مانجو أناناس فراولة توت كرز خوخ مشمش برقوق كمثرى إجاص تين رمان كيوي أفوكادو بابايا ليمون يوسفي كلمنتينا جريب فروت تمر رطب بسر بلح نبق عناب زعرور سفرجل جوافة قشطة ليتشي رامبوتان دوريان جاك فروت مانغوستين باشن فروت كاكي فيجوا كومكوات لايم بوميلو عليق كشمش زبيب جوز هند دراق نكترين'],
 [/نادي|أندية/, 'الهلال النصر الاتحاد الأهلي الشباب الاتفاق التعاون الرائد الفيحاء الفتح الوحدة ضمك أبها الطائي الحزم الخليج الأخدود الرياض العروبة الخلود القادسية النجمة الباطن أحد الجبلين الفيصلي الشعلة العدالة الدرعية جدة العين هجر الأنصار الكوكب الصفا الترجي الوشم الزلفي سدير برشلونة ريال مدريد مانشستر سيتي مانشستر يونايتد ليفربول أرسنال تشيلسي توتنهام بايرن ميونخ دورتموند باريس سان جيرمان يوفنتوس ميلان إنتر روما نابولي أتلتيكو مدريد إشبيلية فالنسيا أياكس بنفيكا بورتو سلتيك رينجرز الأهلي المصري الزمالك الترجي التونسي الوداد الرجاء'],
 [/مطبخ/, 'قدر مقلاة صينية طبق صحن كوب كأس ملعقة شوكة سكين مغرفة ملقط مبشرة مصفاة منخل إبريق غلاية خلاط عصارة ثلاجة فرن موقد ميكروويف غسالة أطباق محمصة صانعة قهوة كيس علبة برطمان زجاجة سلة دلو مكنسة سكين تقطيع لوح تقطيع نشابة مصفاة شاي فنجان دلة براد ترمس حافظة طعام مريلة قفاز فرن منشفة مطبخ صابون أطباق إسفنجة فتاحة علب مقشرة هراسة خفاقة ملعقة خشبية قدر ضغط صاج طاجن زبدية سلطانية صينية تقديم'],
 [/مهن|مهنة/, 'طبيب معلم مهندس نجار خباز سائق طيار ممرض صيدلي محامي قاضي شرطي عسكري إطفائي طباخ خياط حلاق سباك كهربائي ميكانيكي حداد بناء دهان مصور صحفي مذيع ممثل مغني رسام كاتب شاعر مترجم محاسب مبرمج مصمم بائع تاجر مزارع صياد جزار بقال سكرتير مدير رجل أعمال عالم باحث أستاذ مدرب حكم لاعب كرة غواص بحار قبطان مضيف طيران مرشد سياحي عامل نظافة حارس أمن ساعي بريد'],
 [/دول عربية|دولة عربية/, 'السعودية الإمارات قطر الكويت البحرين عمان اليمن العراق سوريا لبنان الأردن فلسطين مصر ليبيا تونس الجزائر المغرب موريتانيا السودان الصومال جيبوتي جزر القمر'],
 [/سفر|شنطة|حقيبة/, 'جواز شنطة شاحن تذكرة فندق كاميرا محفظة مفاتيح جوال عطر مناديل قلم نظارة شمسية سماعات لابتوب تابلت كتاب ملابس حذاء فرشاة أسنان معجون شامبو صابون منشفة أدوية مسكن فيتامينات نقود بطاقة بنكية خريطة دليل سياحي وسادة رقبة قناع عين سدادات أذن مظلة جاكيت قبعة قفازات وشاح جوارب ملابس داخلية بيجاما منبه ساعة يد حقيبة ظهر كيس غسيل محول كهرباء باور بانك'],
 [/مشروب/, 'قهوة شاي عصير لبن ماء ليموناضة كركديه تمر هندي سوبيا جلاب عرقسوس سحلب كاكاو حليب شوكولاتة موكا لاتيه كابتشينو إسبريسو أمريكانو فلات وايت ماتشا شاي أخضر شاي نعناع زنجبيل قرفة يانسون بابونج كمون ليمون نعناع برتقال مانجو فراولة موز أفوكادو كوكتيل سموذي ميلك شيك'],
 [/طائر|طيور/, 'صقر نسر عقاب باز شاهين حدأة حمامة يمامة قمري عصفور دوري كناري بلبل حسون شحرور سمنة هدهد نقار وقواق سنونو خطاف نورس بطريق بجعة إوزة بطة ديك دجاجة طاووس نعامة ببغاء مكاو كوكاتو كاسكو غطاس بلشون لقلق كركي فلامنغو رخمة حوام مرزة عوسق باشق كروان بومة غراب زاغ عقعق أبو زريق'],
 [/جهاز|أجهزة/, 'جوال تلفزيون ثلاجة غسالة مكيف لابتوب كمبيوتر تابلت آيباد شاشة راديو مسجل كاميرا سماعة طابعة ماسح مودم راوتر شاحن مروحة مدفأة سخان مبرد روبوت درون بلايستيشن نينتندو كيبورد ماوس بروجكتر ميكروويف فرن كهربائي غلاية خلاط عصارة مكنسة كهربائية مجفف شعر مكواة ماكينة حلاقة ساعة ذكية سماعات لاسلكية مكبر صوت'],
 [/ألعاب أطفال|لعبة أطفال|ألعاب جماعية/, 'غميضة كورة مطاردة بلوت شطرنج نط حبل دومينو نرد يويو مكعبات ليغو بازل ألغاز ورق كوتشينة هاند طرنيب سيجة منقلة طاولة زهر كيرم تنس طاولة بلياردو بولينغ دارتس شد الحبل كراسي موسيقية سباق أكياس بيضة وملعقة بالونات فقاعات صابون طائرة ورقية سيارات صغيرة دمية عروسة قطار لعبة مسدس ماء رمل ملون صلصال عجينة'],
 [/أخضر/, 'شجرة خيار نعناع ليمون عشب ضفدع ورقة نبتة سبانخ خس جرجير بقدونس كزبرة ريحان فلفل أخضر تفاح أخضر عنب أخضر زيتون أفوكادو بروكلي كوسا بامية ملوخية بازلاء فاصوليا خضراء علم السعودية قميص أخضر سيارة خضراء باب أخضر كرسي أخضر'],
 [/خبز|معجنات/, 'تميس صامولي كرواسون فطيرة مناقيش بريوش خبز عربي خبز تنور خبز صاج خبز بر خبز أبيض خبز أسمر توست باغيت شيباتا فوكاشيا بيتا نان روتي براتا سمبوسة فطاير جبن فطاير لحم فطاير سبانخ بيتزا معجنات مشكلة كعك قرص عقيلي خبز ملة خبز جمر قرصان'],
 [/بحر|محيط|أنهار/, 'البحر الأحمر البحر المتوسط الخليج العربي بحر العرب المحيط الهادئ المحيط الأطلسي المحيط الهندي المحيط المتجمد الشمالي المحيط الجنوبي بحر قزوين البحر الأسود بحر البلطيق بحر الشمال بحر اليابان بحر الصين الجنوبي نهر النيل نهر الفرات نهر دجلة نهر الأمازون نهر الدانوب نهر الراين نهر السين نهر التايمز نهر المسيسيبي نهر اليانغتسي نهر الغانج نهر السند نهر الأردن نهر الليطاني نهر العاصي'],
 [/سيارة/, 'كفر إطار مقود مراية باب محرك فرامل مقعد حزام أمان وسادة هوائية مصباح أمامي مصباح خلفي مساحات زجاج أمامي صندوق خلفي كبوت شنطة عجلة قيادة عداد سرعة مكيف سيارة راديو سماعات بطارية سيارة راديتر دينمو سلف قير ناقل حركة كلتش دفرنس شكمان كاتم صوت لوحة سيارة مفتاح سيارة ريموت'],
 [/رياضة|رياضات/, 'كرة قدم سباحة تنس ملاكمة جري كرة سلة كرة طائرة كرة يد تنس طاولة ريشة طائرة اسكواش جولف هوكي تزلج تزلج على الجليد ركوب خيل فروسية سباق سيارات فورمولا دراجات هوائية ماراثون رفع أثقال كمال أجسام مصارعة جودو كاراتيه تايكوندو كونغ فو مبارزة رماية قوس وسهم غوص ركوب أمواج تجديف كاياك تسلق جبال مشي هرولة يوغا بيلاتس جمباز باليه رقص'],
 [/مجلس/, 'قهوة تمر بخور دلة فنجان مسند كنبة أريكة سجادة بساط طاولة شاي إبريق براد كاسات صحن تمر مبخرة عود دهن عود مسك عنبر مروحة مكيف تلفزيون ريموت وسادة مخدة بطانية لحاف مصباح ثريا لوحة صورة ساعة حائط مرآة ستارة نافذة باب مجلس عربي فرشة زولية مدفأة فحم منقل دلة قهوة فناجين صينية تقديم'],
 [/أصفر|صفراء/, 'موز ليمون شمس ذرة أناناس جبن صفار بيض كركم زعفران خردل عباد الشمس ورد أصفر تفاح أصفر فلفل أصفر بطاطس مقلية إشارة مرور سيارة أجرة تاكسي قلم رصاص ممحاة صفراء كتاب أصفر قميص أصفر'],
 [/تمر/, 'سكري خلاص عجوة صفري عنبرة شيشي برحي روثانة مكتومي خضري سكري القصيم ونّانة مبروم صقعي نبوت سيف رشودي شقرا حلوة الجوف خنيزي لولو فرض خصاب جبلي مشرقي أم الخشب'],
 [/ثلاجة/, 'حليب لبن جبن زبدة بيض عصير خضار فواكه لحم دجاج سمك آيسكريم كريمة قشطة زبادي روب مايونيز كاتشب صلصة مخلل زيتون تمر عسل مربى شوكولاتة كيك بقايا أكل سلطات خيار طماطم خس جزر فلفل بصل ثوم ليمون نعناع بقدونس'],
 [/يطير/, 'طائرة عصفور صقر نسر حمامة بومة فراشة نحلة ذبابة بعوضة خفاش بالون طائرة ورقية درون صاروخ مروحية هليكوبتر منطاد ورقة شجر ريشة غيمة دخان بخار سوبرمان'],
 [/غرفة النوم|غرفة نوم/, 'سرير وسادة مخدة بطانية لحاف شرشف ملاية خزانة دولاب تسريحة مرآة مصباح منبه سجادة ستارة مكيف مروحة كتاب جوال شاحن نظارة ساعة بيجاما شبشب منشفة عطر كريم مرطب مروحة سقف إضاءة خافتة'],
 [/وسيلة نقل|نقل/, 'سيارة حافلة باص قطار مترو ترام دراجة سكوتر طائرة هليكوبتر مروحية سفينة قارب يخت غواصة صاروخ عربة جرار شاحنة إسعاف مطافئ تاكسي أوبر كريم دراجة نارية دباب حصان جمل حمار بغل زورق كانو كاياك بالون منطاد تلفريك مصعد'],
];
let _catBankSets = null;
function catBankFor(prompt) {
  const hit = CAT_BANKS.find(([re]) => re.test(prompt || ''));
  if (!hit) return null;
  if (!_catBankSets) _catBankSets = new Map();
  if (!_catBankSets.has(hit)) {
    const set = new Set();
    String(hit[1] || '').split(/\s+/).filter(Boolean).forEach(w => set.add(hiveKey(w)));
    // عبارات متعددة الكلمات الشائعة تُحفظ كاملة أيضًا
    ['كرة قدم','كرة سلة','كرة طائرة','كرة يد','تنس طاولة','البحر الأحمر','البحر المتوسط','الخليج العربي','بحر العرب','المحيط الهادئ','المحيط الأطلسي','المحيط الهندي','نهر النيل','نهر الفرات','نهر دجلة','حفر الباطن','خميس مشيط','أحد رفيدة','وادي الدواسر','حوطة بني تميم','بلح الشام','أم علي','رز بالحليب','تشيز كيك','آيس كريم','جزر القمر','الدار البيضاء','رام الله','ريال مدريد','مانشستر سيتي','مانشستر يونايتد','باريس سان جيرمان','أتلتيكو مدريد','بايرن ميونخ','فلات وايت','شاي أخضر','ميلك شيك','طائرة ورقية','نط حبل','شد الحبل','كراسي موسيقية','حزام أمان','وسادة هوائية','زجاج أمامي','صندوق خلفي','ناقل حركة','رفع أثقال','كمال أجسام','قوس وسهم','ركوب خيل','ركوب أمواج','تسلق جبال','دهن عود','ساعة حائط','صينية تقديم','خبز عربي','خبز تنور','خبز صاج','فطاير جبن','فطاير لحم','فطاير سبانخ','قرص عقيلي','عصير برتقال'].forEach(w => set.add(hiveKey(w)));
    _catBankSets.set(hit, set);
  }
  return { set: _catBankSets.get(hit), dictId: hit[2] || null, words: String(hit[1] || '').split(/\s+/).filter(Boolean) };
}
function catAnswerOk(prompt, text) {
  const bank = catBankFor(prompt);
  if (!bank) return true; // سؤال بلا بنك معروف: لا نرفض بلا أساس
  const key = hiveKey(text);
  if (!key) return false;
  if (bank.set.has(key)) return true;
  const words = key.split(' ');
  if (words.some(w => bank.set.has(w))) return true; // «شوكولاتة سنكرس»
  if (bank.dictId) return lettersInDict(lettersDictSets()[bank.dictId], text);
  return false;
}
function catBankItems(prompt) {
  const bank = catBankFor(prompt);
  if (!bank) return null;
  if (bank.words.length) return bank.words;
  const dict = (D && D.LETTER_DICT && D.LETTER_DICT[bank.dictId]) || '';
  return String(dict).split(/\s+/).filter(Boolean).slice(0, 80);
}

function trapJudgeText(text, banned) {
  const clean = String(text || '').trim().slice(0, 220);
  const normalized = trapNorm(clean);
  const words = normalized.split(' ').filter(Boolean);
  const bannedNorm = trapNorm(banned).replace(/ /g, '')[0] || '';
  const slip = !!bannedNorm && normalized.replace(/ /g, '').includes(bannedNorm);
  const complete = words.length >= 3 && normalized.replace(/ /g, '').length >= 9;
  return { text: clean, normalized, words: words.length, complete, slip,
    status: !complete ? 'invalid' : (slip ? 'slip' : 'clean') };
}
function spotContext() {
  const g = S && S.game;
  return g && g.mech === 'spotlie' ? 'spotlie:' + g.round + ':' + (g.instanceId || '') : '';
}
function syncSpotContext() {
  const c = spotContext();
  if (c && spotLocal.ctx !== c) { spotLocal.ctx = c; spotLocal.values = ['', '', '']; spotLocal.lieIndex = null; spotLocal.sentCtx = ''; }
  return c;
}
function lettersContext() {
  const g = S && S.game;
  return g && g.mech === 'letters' ? 'letters:' + g.round + ':' + (g.roundId || '') + ':' + g.letter + ':' + (g.cats || []).join('|') : '';
}
function syncLettersContext() {
  const c = lettersContext();
  if (c && lettersLocal.ctx !== c) { lettersLocal.ctx = c; lettersLocal.values = {}; lettersLocal.sentCtx = ''; lettersLocal.autoSentCtx = ''; lettersLocal.isLocked = false; lettersLocal.lockedRoundId = ''; lettersLocal.stopBanner = null; lettersLocal.flushedRoundId = ''; lettersLocal.activeIdx = 0; }
  return c;
}
// حدث STOP_ROUND: قفل فوري على كل جوال (تعطيل+blur+flush+شارة) بلا انتظار حالة المضيف
function lettersStopBannerText(info) {
  if (!info) return '';
  const p = info.stoppedBy ? playerById(info.stoppedBy) : null;
  const name = info.name || (p ? p.name : 'لاعب');
  const emoji = info.emoji || (p ? p.emoji : '');
  return `🛑 ستوب! أوقفها ${emoji ? emoji + ' ' : ''}${name}`;
}
function flushLettersSubmit() {
  const g = S && S.game;
  if (!g || g.mech !== 'letters' || !['play','collect'].includes(g.sub) || isSpectator() || ui.tv) return;
  const rid = g.roundId || '';
  if (lettersLocal.flushedRoundId === rid && rid) return;
  lettersLocal.flushedRoundId = rid;
  syncLettersContext();
  const answers = g.cats.map((_, i) => {
    const el = document.getElementById('letter-in-' + i);
    return String((el && el.value) || lettersLocal.values[i] || '').trim();
  });
  const keep = g.submitted.includes(me.id) && answers.every(t => !t);
  sendActReliable('letters-submit', { answers, keep, auto: true, roundId: rid },
    'letters-flush:' + lettersLocal.ctx + ':' + answers.join('|')).then(ok => {
      if (!ok && lettersLocal.flushedRoundId === rid) lettersLocal.flushedRoundId = '';
    });
}
function applyLettersStop(payload, opts) {
  opts = opts || {};
  const g = S && S.game;
  if (!g || g.mech !== 'letters' || !['play','collect'].includes(g.sub) || !payload) return false;
  if (payload.roundId && g.roundId && payload.roundId !== g.roundId) return false; // ستوب جولة سابقة
  const rid = payload.roundId || g.roundId || '';
  if (lettersLocal.isLocked && lettersLocal.lockedRoundId === rid) return false; // مكرر
  lettersLocal.isLocked = true; lettersLocal.lockedRoundId = rid;
  const p = payload.stoppedBy ? playerById(payload.stoppedBy) : null;
  lettersLocal.stopBanner = { stoppedBy: payload.stoppedBy || '', stoppedAt: payload.stoppedAt || Date.now(),
    roundId: rid, name: payload.name || (p ? p.name : ''), emoji: payload.emoji || (p ? p.emoji : '') };
  // تعطيل فوري + إغلاق الكيبورد على نفس العقد (بلا إعادة رسم تفقد النص)
  document.querySelectorAll('.letters-input').forEach(el => { el.disabled = true; el.readOnly = true; });
  const btn = document.getElementById('letters-stop-btn'); if (btn) btn.disabled = true;
  const ae = document.activeElement;
  if (ae && ae.classList && ae.classList.contains('letters-input') && ae.blur) ae.blur();
  if (!document.querySelector('[data-letters-stop-banner]')) {
    const host = document.querySelector('.letters-head') || document.querySelector('.letters-form') ||
      document.querySelector('.letters-collect') || document.querySelector('.wrap');
    if (host) {
      const div = document.createElement('div');
      div.className = 'letters-stop-banner'; div.dataset.lettersStopBanner = '1'; div.setAttribute('role', 'status');
      div.textContent = lettersStopBannerText(lettersLocal.stopBanner);
      host.parentNode.insertBefore(div, host);
    }
  }
  if (!opts.skipFlush) flushLettersSubmit();
  return true;
}
function broadcastStopRound(payload) {
  if (channel && connected) channel.send({ type: 'broadcast', event: 'STOP_ROUND', payload });
}
function answerContext() {
  if (!S) return 'home';
  if (S.phase === 'board' && S.board && S.board.open)
    return 'board:' + (S.board.open.openId || (S.board.open.cat + ':' + S.board.open.row));
  const g = S.game;
  // v68: سياق الإجابة مربوط بالدور نفسه في ألعاب الأدوار، فحالة إرسال دور
  // سابق (عدّاد/معلومة كاذبة/رسّام أو شارح) تُمسح فور تغيّر الدور ولا
  // تظهر أسفل زر إرسال الدور التالي كأنها تخصّه.
  const turn = !g ? '' : g.mech === 'hotpotato' && g.hot ? ':hot:' + (g.hot.turnId || '') + ':' + (g.hot.currentId || '')
    : g.mech === 'spotlie' && g.spot ? ':spot:' + (g.spot.turnId || '') + ':' + (g.spot.ownerId || '')
    : g.actorId ? ':actor:' + g.actorId : '';
  return S.phase + ':' + (g ? g.id + ':' + g.round + ':' + g.sub + ':' + (g.instanceId || '') + turn : '');
}
function syncAnswerContext() {
  const c = answerContext();
  if (answerLocal.ctx !== c) { answerLocal.ctx = c; answerLocal.values = {}; answerLocal.sent = {}; answerLocal.lastKey = {}; answerLocal.pending = {}; ui.draft = ''; }
  return c;
}
function setAnswerSent(id, msg) {
  answerLocal.sent[id] = msg || '';
  // v68: «تم الإرسال» تأكيد لحظي يختفي بعد ثوانٍ (ومع تغيّر سياق الدور
  // أصلًا) — لا يبقى معلّقًا لدور لاحق. الرفض/التحقق يبقيان حتى يُحسما.
  clearTimeout(answerLocal.sentTimers[id]);
  if (msg && msg.startsWith('تم الإرسال')) {
    const ctx = answerLocal.ctx;
    answerLocal.sentTimers[id] = setTimeout(() => {
      if (answerLocal.ctx === ctx && answerLocal.sent[id] === msg) setAnswerSent(id, '');
    }, 2500);
  }
  const el = document.querySelector(`[data-sent-for="${id}"]`);
  if (el) { el.textContent = msg || ''; el.hidden = !msg;
    el.classList.toggle('is-error', !!msg && !msg.startsWith('تم الإرسال') && !msg.startsWith('جارٍ')); }
}
// رفض المضيف لإجابة: يمسح «تم الإرسال» المتفائلة وحارس التكرار، ورسالة الرفض
// وحدها تظهر داخل التدفق أسفل زر الإرسال (مساحة محجوزة) — لا تنبيه عائم فوق الرقائق.
function applyAnswerReject(id, msg) {
  delete answerLocal.lastKey[id]; delete answerLocal.pending[id];
  setAnswerSent(id, msg || '');
}
function rejectAnswer(from, msg, id = 'ans-in') {
  if (from !== me.id) sendPriv(from, 'card-msg', { msg, answerReject: id });
  else applyAnswerReject(id, msg);
}
// قبول العدّاد يُعرف من الحالة نفسها: إجابتي ظهرت بالمقبولة بعد إرسالي.
// قبلها الحالة «جارٍ التحقق» فقط — «تم الإرسال» لا تسبق قبول المضيف أبدًا.
function syncHotPending() {
  const p = answerLocal.pending['ans-in']; if (!p) return;
  const g = S && S.game;
  if (!g || g.mech !== 'hotpotato' || !g.hot) { delete answerLocal.pending['ans-in']; return; }
  const answers = g.hot.answers || [];
  if (answers.length > p.baseCount && answers.slice(p.baseCount).some(a => a.pid === me.id && norm(a.text) === norm(p.text))) {
    delete answerLocal.pending['ans-in'];
    // v68: قبول العدّاد يمرّر الدور فورًا، فإظهار «تم الإرسال» بعده يقع
    // بدور اللاعب التالي ويبدو يخصّه. التأكيد هو ظهور الإجابة بالمقبولة
    // ومرور الدور؛ لا حالة إلا إن بقي الدور عندي فعلًا.
    setAnswerSent('ans-in', g.sub === 'play' && g.hot.currentId === me.id ? 'تم الإرسال ✅' : '');
  } else if (g.sub !== 'play' || g.hot.currentId !== me.id) {
    // مرّ الدور/انفجر دون قبول إجابتي: لا «تم الإرسال» كاذبة
    delete answerLocal.pending['ans-in']; delete answerLocal.lastKey['ans-in'];
    if ((answerLocal.sent['ans-in'] || '').startsWith('جارٍ')) setAnswerSent('ans-in', '');
  }
}
function AnswerInputBar(o) {
  const ctx = syncAnswerContext();
  const sent = answerLocal.sent[o.id] || '';
  return `<div class="answer-bar${o.big ? ' big' : ''} ${o.rowCls || ''}" data-answer-field="${o.id}" data-answer-ctx="${esc(ctx)}">
    <div class="row answer-row">
      <input class="field" id="${o.id}" type="${o.type || 'text'}" placeholder="${esc(o.placeholder || '')}"
        value="${esc(answerLocal.values[o.id] || '')}" enterkeyhint="send" autocomplete="off"
        oninput="MG.answerInput('${o.id}',this.value)"
        onkeydown="if(event.key==='Enter'){event.preventDefault();MG.submitAnswerBar('${o.id}')}">
      <button type="button" class="btn answer-send${o.big ? ' big' : ''}" onclick="MG.submitAnswerBar('${o.id}')">${o.label}</button>
    </div>
    <div class="sent-status${sent && !sent.startsWith('تم الإرسال') && !sent.startsWith('جارٍ') ? ' is-error' : ''}" data-sent-for="${o.id}" role="status" ${sent ? '' : 'hidden'}>${esc(sent)}</div>
  </div>`;
}
let lastInputAt = 0, deferredRenderTimer = null, lastRenderSig = '';
document.addEventListener('input', e => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) lastInputAt = Date.now();
}, true);
document.addEventListener('focusout', e => {
  if (e.target && (ANSWER_FIELDS.has(e.target.id) || String(e.target.id || '').startsWith('letter-in-') || String(e.target.id || '').startsWith('spot-in-')) && deferredRenderTimer) {
    clearTimeout(deferredRenderTimer); deferredRenderTimer = null;
    setTimeout(() => render(), 60); // طبّق التحديث المؤجل بعد مغادرة الحقل
  }
}, true);
// ارتفاع الكيبورد من visualViewport: حشوة سفلية فقط، دون scrollTo أو قفز
let lastViewportBox = '', maxLayoutH = 0, viewportSyncTimer = null;
let kbFocusAssumed = false, kbSeenOpen = false; // v83: تركيز حقل الحروف على لمسية قصيرة يفعّل وحدة-وحدة فورًا
function syncKeyboardInset(event) {
  const vv = window.visualViewport;
  const layoutH = window.innerHeight || (vv && vv.height) || 0;
  // iOS مع interactive-widget=resizes-content قد يصغّر innerHeight نفسه مع
  // الكيبورد، فالفرق innerHeight-vv.height يصير صفرًا وتفشل كشوفات سابقة.
  // الأساس هو أكبر ارتفاع تخطيط شوهد بلا حقل مركّز، والمرئي هو vv.height حرفيًا.
  const focused = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (!focused) maxLayoutH = Math.max(maxLayoutH, layoutH, vv ? Math.round(vv.height) : 0);
  const vvh = Math.max(200, vv ? Math.round(vv.height) : layoutH);
  const vvt = vv ? Math.round(vv.offsetTop) : 0;
  let kb = Math.max(0, layoutH - vvh - vvt, (maxLayoutH || layoutH) - vvh);
  if (kb < 80) kb = 0;
  kb = Math.min(kb, Math.round((maxLayoutH || layoutH) * 0.65));
  const box = kb + '|' + vvh + '|' + vvt;
  if (box === lastViewportBox && event && event.type === 'scroll') return;
  const changed = box !== lastViewportBox;
  lastViewportBox = box;
  if (changed) {
    const st = document.documentElement.style;
    st.setProperty('--kb', kb + 'px');
    st.setProperty('--kb-offset', kb + 'px');
    st.setProperty('--vvh', vvh + 'px');
    st.setProperty('--vvt', vvt + 'px');
  }
  if (kb > 0) kbSeenOpen = true;
  else if (kbSeenOpen) { kbSeenOpen = false; kbFocusAssumed = false; } // أُغلق الكيبورد فعليًا: ارجع للكل معًا
  document.body.classList.toggle('kb-open', kb > 0 || kbFocusAssumed);
  // بعد تطبيق الارتفاع الجديد يقيس المتصفح التخطيط، ثم تُضبط اللوحة داخله
  requestAnimationFrame(() => fitDrawCanvas());
}
function syncViewportSoon() {
  // حركة كيبورد iOS تستغرق ~300ms ولا تطلق resize دائمًا بكل خطوة
  [0, 60, 150, 300, 500].forEach(ms => setTimeout(() => syncKeyboardInset(), ms));
}
function fitDrawCanvas() {
  ['draw-canvas', 'draw-view-canvas'].forEach(id => {
    const cv = document.getElementById(id);
    if (!cv || !cv.parentElement) return;
    const wrap = cv.parentElement;
    const availW = wrap.clientWidth, availH = wrap.clientHeight;
    if (!availW || !availH) return; // تخطيط لم يُقَس بعد (jsdom/إخفاء): CSS يحفظ النسبة
    const scale = Math.min(availW / cv.width, availH / cv.height);
    cv.style.width = Math.max(1, Math.floor(cv.width * scale)) + 'px';
    cv.style.height = Math.max(1, Math.floor(cv.height * scale)) + 'px';
  });
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncKeyboardInset);
  window.visualViewport.addEventListener('scroll', syncKeyboardInset);
}
window.addEventListener('resize', syncKeyboardInset);
window.addEventListener('orientationchange', () => { maxLayoutH = 0; syncViewportSoon(); });
document.addEventListener('focusin', e => {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
    // v83: على جوال لمسي (مؤشر خشن، عرض ≤600 وارتفاع ≤1050) تركيز حقل
    // «اسم حيوان جماد» يعني كيبوردًا قادمًا، ففعّل وحدة-وحدة فورًا دون
    // انتظار انكماش visualViewport (قد يتأخر/لا يصل ببعض متصفحات iOS).
    // سطح المكتب والأجهزة الواسعة لا تتأثر، وإن أُغلق الكيبورد بعد فتحه
    // أو غادر التركيز الحقول يُلغى الافتراض في syncKeyboardInset/هنا.
    if (e.target.closest && e.target.closest('.letters-stage') &&
        window.matchMedia && matchMedia('(pointer:coarse)').matches &&
        window.innerWidth <= 600 && window.innerHeight <= 1050) {
      kbFocusAssumed = true;
      document.body.classList.add('kb-open');
    }
    syncViewportSoon();
  }
}, true);
document.addEventListener('focusout', e => {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
    setTimeout(() => {
      const ae = document.activeElement;
      if (!ae || !ae.closest || !ae.closest('.letters-stage')) {
        kbFocusAssumed = false; kbSeenOpen = false; syncKeyboardInset();
      }
    }, 80);
    syncViewportSoon();
  }
}, true);
syncKeyboardInset();
function focusedAnswerField() {
  const ae = document.activeElement;
  return (ae && (ANSWER_FIELDS.has(ae.id) || String(ae.id || '').startsWith('letter-in-') || String(ae.id || '').startsWith('spot-in-'))) ? ae : null;
}
function typingAnswerNow() { return !!focusedAnswerField() && Date.now() - lastInputAt < 700; }
// بصمة بنيوية: تغيّرها يعني شاشة/طورًا جديدًا يجب رسمه فورًا حتى أثناء الكتابة
function renderSig() {
  if (ui.screen === 'home' || !S) return 'home';
  const g = S.game, b = S.board;
  return [S.phase, g && g.id, g && g.round, g && g.sub,
    S.buzzer && S.buzzer.winner && S.buzzer.winner.id,
    g && g.spot ? (g.spot.ownerId || '') + ':' + (g.spot.turnId || '') : '',
    g && g.hot ? (g.hot.currentId || '') + ':' + (g.hot.turnId || '') : '',
    g && g.hive ? Object.keys(g.hive.merges || {}).length : '',
    b && b.open ? (b.open.catId || b.open.catTitle) + ':' + b.open.row + ':' + (b.open.revealed ? 1 : 0) : '',
  ].join('|');
}
let audioCtx = null;
// سجل واحد للمؤقتات/الاشتراكات/طلبات الشبكة: مرجع واحد لكل منها وتنظيف إلزامي
// عند مغادرة الغرفة أو تبديل الشاشة، حتى لا تتراكم مع التنقل لوبي↔لعبة.
const timers = { host: null, timer: null, cloud: null, joinWait: null, cloudKick: null };
let authSub = null, authInitDone = false, onlineHandler = null;
let screenAbort = ('AbortController' in window) ? new AbortController() : null;
let cloudAbort = null, lastScreenKey = '';
function newAbort() { return ('AbortController' in window) ? new AbortController() : null; }
function abortCtl(c) { try { if (c) c.abort(); } catch (e) {} }
function resetScreenAbort() { abortCtl(screenAbort); screenAbort = newAbort(); return screenAbort && screenAbort.signal; }
function withSignal(q, signal) { return (q && signal && typeof q.abortSignal === 'function') ? q.abortSignal(signal) : q; }
const isAbortErr = e => !!e && (e.name === 'AbortError' || e.code === 20 || /abort/i.test(e.message || ''));
function clearTimerRef(k) { if (timers[k]) { clearTimeout(timers[k]); clearInterval(timers[k]); timers[k] = null; } }
function abortCloud() { abortCtl(cloudAbort); cloudAbort = null; }
function cleanupRoomRuntime() {
  clearTimeout(reconnectTimer); reconnectTimer = null;
  clearTimeout(connGraceTimer); connGraceTimer = null;
  clearWordRetry(); clearTimeout(hostOfflineTimer); hostOfflineTimer = null;
  clearTimerRef('joinWait'); clearTimerRef('cloudKick');
  abortCloud(); resetScreenAbort();
  if (confettiRaf) { cancelAnimationFrame(confettiRaf); confettiRaf = null; }
  releaseWakeLock();
}

// v67: التنبيهات داخل تدفق الصفحة في خانة محجوزة أعلى المحتوى (لوبي/ألعاب/رئيسية)
// — لا عائمة فوق رقائق اللاعبين أو المؤقت أو السؤال أو الحقل، وظهورها لا يزيح شيئًا.
const alertState = { toast: '', notice: '' };
const alertTimers = { toast: null, notice: null };
function paintAlerts() {
  document.querySelectorAll('[data-alert-toast]').forEach(el => { el.textContent = alertState.toast; el.hidden = !alertState.toast; });
  document.querySelectorAll('[data-alert-notice]').forEach(el => { el.textContent = alertState.notice; el.hidden = !alertState.notice; });
}
function showAlert(kind, msg, ms) {
  alertState[kind] = String(msg || ''); paintAlerts();
  clearTimeout(alertTimers[kind]);
  alertTimers[kind] = setTimeout(() => { alertState[kind] = ''; paintAlerts(); }, ms);
}
function toast(msg) { showAlert('toast', msg, 2600); }
function notice(msg, ms = 3000) { showAlert('notice', msg, ms); }
function alertSlotHtml() {
  return `<div class="alert-slot" data-alert-slot>` +
    `<div class="notice" data-alert-notice role="status" ${alertState.notice ? '' : 'hidden'}>${esc(alertState.notice)}</div>` +
    `<div class="toast" data-alert-toast role="alert" ${alertState.toast ? '' : 'hidden'}>${esc(alertState.toast)}</div></div>`;
}
// مهلة ٢.٥ ثانية قبل إظهار «إعادة اتصال» حتى لا يرمش المؤشر عند انقطاعات لحظية/إعادة اشتراك
function setConnected(raw) {
  connected = raw;
  if (raw) { clearTimeout(connGraceTimer); connGraceTimer = null; connShown = true; }
  else if (connShown && !connGraceTimer) {
    connGraceTimer = setTimeout(() => { connGraceTimer = null; if (!connected) { connShown = false; render(); } }, 2500);
  }
}
function beep(freq, dur = .15, delay = 0) {
  if (ui.muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; o.type = 'sine';
    g.gain.setValueAtTime(.12, audioCtx.currentTime + delay);
    g.gain.exponentialRampToValueAtTime(.001, audioCtx.currentTime + delay + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(audioCtx.currentTime + delay); o.stop(audioCtx.currentTime + delay + dur);
  } catch (e) {}
}
const sndStart = () => { beep(660, .12); beep(880, .15, .12); };
const sndEnd = () => { beep(880, .15); beep(660, .2, .15); };
const sndWin = () => [523, 659, 784, 1046].forEach((f, i) => beep(f, .22, i * .13));
const sndTick = () => beep(1050, .06);
const sndWhistle = () => { beep(1560, .16); beep(1560, .22, .2); };
const sndBan = () => { beep(220, .18); beep(165, .28, .16); };
const sndSteal = () => [880, 1174, 1568].forEach((f, i) => beep(f, .12, i * .09));
const sndBuzz = () => { beep(740, .14); beep(740, .2, .16); };
const sndBoom = () => { beep(140, .35); beep(90, .5, .08); beep(60, .6, .18); };
function playFx(kind) {
  if (kind === 'ban') sndBan();
  else if (kind === 'steal') sndSteal();
  else if (kind === 'buzz') sndBuzz();
  else if (kind === 'big500') { confetti(); sndWin(); buzz([60,40,90]); }
  else if (kind === 'whistle') sndWhistle();
  else if (kind === 'boom') { sndBoom(); buzz([120,50,160]); }
}
// بث مؤثر صوتي/احتفالي لكل الأجهزة (المضيف يشغّله محليًا والبقية عند وصول الحالة)
function fx(kind) { if (S) S.lastFx = { id: Date.now() + Math.random(), kind }; playFx(kind); }

// ---------- Wake Lock: إبقاء الشاشة مضيئة أثناء الجولات النشطة فقط ----------
// طلب واحد معلّق كحد أقصى ومستمع تحرير واحد: render() ينادي syncWakeLock عند كل
// تحديث حالة، وبدون الحارس كانت الطلبات والمستمعات تتراكم وتثقل الشاشة.
let wakeLock = null, wakeLockPending = false;
const wakeWanted = () => !!(S && ['game','board','board-setup'].includes(S.phase) &&
  document.visibilityState === 'visible');
async function releaseWakeLock() {
  const lock = wakeLock; wakeLock = null;
  try { if (lock) await lock.release(); } catch (e) {}
}
async function syncWakeLock() {
  if (!wakeWanted()) { if (wakeLock) await releaseWakeLock(); return; }
  if (wakeLock || wakeLockPending || !('wakeLock' in navigator)) return;
  wakeLockPending = true; // صاحب الطلب وحده يصفّر العلم في finally
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!wakeWanted()) { try { await lock.release(); } catch (e) {} return; }
    wakeLock = lock;
    lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; }, { once: true });
  } catch (e) { wakeLock = null; } // تعطل آمن إن لم يدعمه المتصفح
  finally { wakeLockPending = false; }
}
document.addEventListener('visibilitychange', () => {
  // يُعاد الطلب فقط عند العودة للمرئي وأثناء جولة نشطة؛ عند الإخفاء يُحرر فورًا
  if (document.visibilityState === 'visible') syncWakeLock();
  else releaseWakeLock();
});

let confettiRaf = null;
function confetti() {
  const c = $('#confetti'); if (!c || document.visibilityState !== 'visible') return;
  const x = c.getContext('2d'); if (!x) return;
  if (confettiRaf) cancelAnimationFrame(confettiRaf); // احتفال واحد فقط، لا حلقات متراكمة
  c.width = innerWidth; c.height = innerHeight;
  const parts = Array.from({length: 90}, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * .4,
    w: 6 + Math.random() * 7, h: 8 + Math.random() * 8, vy: 2 + Math.random() * 3.5, vx: -1.5 + Math.random() * 3,
    r: Math.random() * Math.PI, vr: -.1 + Math.random() * .2,
    col: ['#10C98D','#2E9BFF','#F5B544','#9B6BFF','#FF5D6C'][Math.floor(Math.random() * 5)] }));
  const t0 = Date.now();
  (function frame() {
    x.clearRect(0, 0, c.width, c.height);
    parts.forEach(p => { p.x += p.vx; p.y += p.vy; p.r += p.vr;
      x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.col; x.fillRect(-p.w/2, -p.h/2, p.w, p.h); x.restore(); });
    if (Date.now() - t0 < 3400 && document.visibilityState === 'visible') confettiRaf = requestAnimationFrame(frame);
    else { confettiRaf = null; x.clearRect(0, 0, c.width, c.height); }
  })();
}

// ---------- الشبكة ----------
function newHostSecrets() { return { answers: {}, votes: {}, secret: {}, used: {}, genUsed: [], boardCells: null, boardOpen: null, snapshot: null, currentRound: null }; }
function freshState(code) {
  return { v: 0, code, hostId: me.id, coHosts: [], phase: 'lobby',
    players: [{ id: me.id, name: me.name, emoji: me.emoji, avatar: me.avatar || '', score: 0, host: true, online: true }],
    selected: 'majority', rounds: 3, botLevel: ui.botLevel || 'medium', generated: [], game: null, board: null, prevRanks: {}, activeRoundSnapshot: null, scoreLedger: [], gameLedgers: {}, scoreBreakdown: [],
    lettersCfg: { dur: 60, stop: false, cats: [...LETTER_CATS_DEFAULT], excludeHard: true }, lettersUsed: [],
    letterTrapCfg: { mode: 'auto', letter: 'م', dur: 20 }, spotLieCfg: { domain: 'self', writeDur: 60, voteDur: 30 },
    hotPotatoCfg: { dur: 10, penalty: 'out', points: 3 }, hiveMindCfg: { cat: 'misc', dur: 30 }, photoGuessCfg: { cat: 'random', dur: 30 },
    teams: { enabled: false, assign: {} }, gallery: [], bestDraw: null,
    excludedQuestionIds: excludedQuestionIds(),
    sessionId: uid(), lastFx: null, tournament: null, sentAt: Date.now(), displayCount: 0,
    buzzer: { enabled: false, open: false, winnerId: null, winnerName: '', winnerEmoji: '', roundId: 0, openedAt: null, winnerAt: null },
    stats: { games: {}, cats: {}, players: {}, teams: {} } };
}
// ---------- حتى 5 مضيفين: أساسي واحد + حتى 4 مساعدين ----------
const coHostIds = () => (S && Array.isArray(S.coHosts) ? S.coHosts : []).filter(id => id && id !== S.hostId && S.players.some(p => p.id === id && !p.bot)).slice(0, 4); // الكمبيوتر لا يصير مضيفًا أبدًا
const hostIds = () => S ? [S.hostId, ...coHostIds()] : [];
const isAnyHostId = id => !!S && hostIds().includes(id);
const amAnyHost = () => !isSpectator() && isAnyHostId(me.id);
const presenceRole = () => isSpectator() ? 'display' : (isHost ? 'host' : (amAnyHost() ? 'cohost' : 'player'));
function trackPresence() {
  if (!channel || !connected) return Promise.resolve();
  return channel.track(isSpectator()
    ? { id: displayId, role: 'display', isSpectator: true, host: false }
    : { id: me.id, name: me.name, emoji: me.emoji, host: isHost, role: presenceRole(), isSpectator: false }).catch(() => {});
}
// نسخة حالة كاملة موجهة للمساعدين وحدهم (سجل نقاط وأسرار وضربات) حتى يترقى
// أقدمهم دون فقدان جولة. لا تصل بقية اللاعبين ولا التلفزيون في الواجهة، لكنها
// تمر بقناة البث العامة كأي priv: لاعب تقني يتنصت قد يراها (حد معماري معروف).
function scheduleHostSync(force) {
  if (!isHost || !S || !coHostIds().length) return;
  const send = () => { hostSyncTimer = null;
    if (!isHost || !S) return;
    const snap = JSON.parse(JSON.stringify({ S, H, at: Date.now(), v: S.v }));
    coHostIds().forEach(id => sendPriv(id, 'host-backup', snap)); };
  if (force) { clearTimeout(hostSyncTimer); send(); return; }
  if (!hostSyncTimer) hostSyncTimer = setTimeout(send, 400);
}
function oldestOnlineCoHost() {
  const present = ui._presentIds;
  return coHostIds().find(id => {
    const pl = S.players.find(x => x.id === id);
    return pl && pl.online !== false && (!present || present.has(id));
  }) || null;
}
function promoteSelf(force) {
  if (isHost || isSpectator() || !S || !shadowHost || !shadowHost.S) return false;
  if (S.hostId === me.id) return false;
  if (!force && oldestOnlineCoHost() !== me.id) return false;
  if (force && !coHostIds().includes(me.id)) return false;
  const snap = JSON.parse(JSON.stringify(shadowHost));
  S = snap.S; H = snap.H || newHostSecrets();
  S.hostId = me.id;
  S.coHosts = (S.coHosts || []).filter(id => id !== me.id && S.players.some(p => p.id === id)).slice(0, 4);
  S.players.forEach(pl => { pl.host = pl.id === me.id; if (pl.id === me.id) pl.online = true; });
  isHost = true; shadowHost = null; lastSentView = null; patchesSinceFull = 0;
  channelKey = curCode + '|host'; ui.hostOnline = true;
  clearTimeout(hostOfflineTimer); hostOfflineTimer = null;
  clearTimeout(promoteTimer); promoteTimer = null;
  try { localStorage.setItem('mg-room', JSON.stringify({ code: curCode, host: true, at: Date.now() })); } catch (e) {}
  rebuildScoresFromLedger();
  trackPresence();
  pushState(true); // نسخة جديدة برقم أعلى: الكل ينتقل للمضيف الجديد
  if (S.game && S.game.actorId) deliverRoundWord();
  if (H.secret && H.secret.priv) Object.entries(H.secret.priv).forEach(([pid, kinds]) =>
    Object.entries(kinds).forEach(([k, v]) => { if (pid !== me.id) sendPriv(pid, k, v); }));
  hostDrawSnapshot('*');
  scheduleHostSync(true);
  saveHostBackup(true);
  toast('ترقيت لمضيف أساسي 👑 اللعب مستمر');
  render();
  return true;
}
function schedulePromotion() {
  if (isHost || isSpectator() || promoteTimer || !S || !coHostIds().includes(me.id)) return;
  promoteTimer = setTimeout(() => { promoteTimer = null;
    if (!isHost && ui.hostOnline === false) promoteSelf(false);
  }, HOST_GRACE_MS);
}
// ---------- تسليم الكلمة السرية لصاحب الدور (رسّام/شارح) ----------
const roundIdOf = g => (g && (g.roundId || g.instanceId)) || '';
const isActorRound = g => !!g && (g.mech === 'draw' || g.mech === 'forbidden') && g.sub === 'play';
function validWordData(g, data) {
  if (!isActorRound(g) || !data || !data.word) return false;
  if (data.roundId && data.roundId !== roundIdOf(g)) return false; // حزمة جولة أخرى
  const owner = data.drawerId || data.clueGiverId || g.actorId;
  return owner === g.actorId;
}
const myWordReady = g => !!g && g.actorId === me.id && !isSpectator() && !ui.tv && validWordData(g, priv.word);
function clearWordRetry() { clearTimeout(wordReq.timer); wordReq.timer = null; }
// طلب صريح REQUEST_ROUND_WORD: فوري عند بدء الجولة/إعادة الاشتراك، ثم إعادة
// تلقائية كل 1.5 ثانية حتى 3 محاولات إن لم تصل كلمة هذه الجولة.
function requestRoundWord(manual) {
  const g = S && S.game;
  if (!isActorRound(g) || g.actorId !== me.id || isSpectator() || ui.tv) return;
  if (myWordReady(g)) { clearWordRetry(); return; }
  const rid = roundIdOf(g);
  if (manual || wordReq.roundId !== rid) { wordReq = { roundId: rid, attempts: 0, timer: null }; }
  if (wordReq.attempts >= 4 && !manual) return; // طلب أول + 3 إعادات
  wordReq.attempts++;
  sendAct('request-round-word', { roundId: rid,
    ...(g.mech === 'draw' ? { drawerId: me.id } : { clueGiverId: me.id }) });
  clearWordRetry();
  if (wordReq.attempts < 4) wordReq.timer = setTimeout(() => {
    wordReq.timer = null;
    const gg = S && S.game;
    if (gg && roundIdOf(gg) === rid && !myWordReady(gg)) requestRoundWord();
  }, 1500);
}
// عند كل حالة/اشتراك: إن كنت صاحب الدور وكلمتي ناقصة اطلبها (مرة لكل جولة تلقائيًا)
function ensureRoundWord() {
  const g = S && S.game;
  if (!isActorRound(g) || g.actorId !== me.id || isSpectator() || ui.tv) return;
  if (myWordReady(g)) { clearWordRetry(); return; }
  if (wordReq.roundId !== roundIdOf(g)) requestRoundWord();
}
// إقرار وصول السرّ للمضيف (تشخيص ظاهر: يعرف أن الكلمة وصلت صاحبها دون كشفها)
function ackSecret(kind) {
  const g = S && S.game; if (!g || isHost || isSpectator()) return;
  const key = kind + ':' + (g.instanceId || '');
  if (secretAckSent === key) return; secretAckSent = key;
  sendAct(kind === 'word' ? 'word-ack' : 'card-ack', { roundId: roundIdOf(g) });
}
function requestCard(manual) {
  const g = S && S.game;
  if (!g || g.mech !== 'out' || isSpectator() || ui.tv) return;
  if (g.sub === 'secret' && priv.card) { clearTimeout(cardReq.timer); return; }
  if (g.sub === 'rescue' && priv.rescue) { clearTimeout(cardReq.timer); return; }
  if (!['secret','rescue'].includes(g.sub)) return;
  const rid = g.instanceId || '';
  if (manual || cardReq.roundId !== rid) cardReq = { roundId: rid, attempts: 0, timer: null };
  if (cardReq.attempts >= 4 && !manual) return;
  cardReq.attempts++;
  sendAct('request-card', { roundId: rid });
  clearTimeout(cardReq.timer);
  if (cardReq.attempts < 4) cardReq.timer = setTimeout(() => {
    cardReq.timer = null;
    const gg = S && S.game;
    if (gg && gg.instanceId === rid) requestCard();
  }, 1500);
}
function ensureSecret() { ensureRoundWord(); requestCard(); }
// حزمة كلمة وصلتني: تُقبل إن طابقت الجولة الحالية، وتُخزّن إن سبقت حالتها،
// وتُتجاهل إن كانت لجولة عرفناها وانتهت أو لصاحب دور غيري.
function applyWordPriv(data) {
  if (!data || !data.word || isSpectator()) return false;
  const g = S && S.game;
  if (g && validWordData(g, data) && g.actorId === me.id) {
    priv.word = data; privPendingWord = null; clearWordRetry(); ackSecret('word'); return true;
  }
  if (data.roundId && !seenRoundIds.has(data.roundId) &&
      (data.drawerId || data.clueGiverId) === me.id) {
    privPendingWord = data; return false; // سبقت حالة جولتها: تُطبّق عند وصولها
  }
  // مضيف بنسخة أقدم يرسل الكلمة بلا رقم جولة وقبل الحالة: تُحفظ مؤقتًا وتُطبّق
  // عند تغيّر الجولة إن كنت صاحب دورها، بدل رميها والبقاء بلا كلمة
  if (!data.roundId && !(g && g.actorId === me.id && isActorRound(g))) {
    privPendingWord = { ...data, _at: Date.now() }; return false;
  }
  return false;
}
// المضيف: حزمة الكلمة الحالية مربوطة برقم الجولة وصاحب الدور
function hostWordPayload() {
  const g = S && S.game;
  if (!isActorRound(g) || !H || !H.secret || !H.secret.word) return null;
  return { word: H.secret.word, ...(g.mech === 'forbidden' ? { forb: H.secret.forb || [] } : {}),
    roundId: roundIdOf(g), mech: g.mech,
    ...(g.mech === 'draw' ? { drawerId: g.actorId } : { clueGiverId: g.actorId }) };
}
function deliverRoundWord() { // SYNC_ROUND_STATE لصاحب الدور وحده
  const payload = hostWordPayload(); if (!payload) return false;
  setPriv(S.game.actorId, 'word', payload);
  if (S.game.actorId === me.id) render();
  return true;
}
function connect(code, asHost) {
  // اشتراك واحد يعتمد على كود الغرفة والدور فقط: لا يُعاد إنشاؤه عند الفلاتر/السكرول/النقاط/إعادة الرسم
  const key = code + '|' + (asHost ? 'host' : (isSpectator() ? 'display' : 'player'));
  if (channel && channelKey === key && ['joined', 'joining'].includes(channel.state)) {
    isHost = asHost; curCode = code; intentionalLeave = false; return;
  }
  isHost = asHost; curCode = code; intentionalLeave = false;
  if (asHost) { myRole = 'player'; me.role = 'player'; me.isSpectator = false; }
  const presenceId = isSpectator() ? displayId : me.id;
  const gen = ++connGen; // ردود القنوات القديمة بعد إعادة الاتصال تُتجاهل
  ensureSb(); // عميل واحد للحساب والغرف يُعاد استخدامه عند إعادة الاتصال
  if (!sb) { ui.waiting = false; ui.joinError = 'تعذر تحميل خدمة الغرف — تحقق من الاتصال وحدّث الصفحة'; toast(ui.joinError); render(); return; }
  if (channel && sb) { const old = channel; channel = null; sb.removeChannel(old).catch(() => {}); }
  channelKey = key;
  connected = false; connShown = true; // عرض متفائل + مهلة: «إعادة اتصال» لا تظهر إلا إن طال الانقطاع
  clearTimeout(connGraceTimer);
  connGraceTimer = setTimeout(() => { connGraceTimer = null; if (!connected) { connShown = false; render(); } }, 2500);
  channel = sb.channel('room:' + code, { config: { broadcast: { self: false }, presence: { key: presenceId } } });
  channel.on('broadcast', { event: 'state' }, ({ payload }) => {
    if (gen !== connGen || !payload) return;
    // مضيف أساسي عاد بعد ترقية مساعد: يتنحى ويقبل نسخة المضيف الجديد الأعلى
    if (isHost && payload.hostId && payload.hostId !== me.id && S && payload.code === S.code && payload.v > S.v) {
      isHost = false; channelKey = curCode + '|' + (isSpectator() ? 'display' : 'player');
      try { localStorage.setItem('mg-room', JSON.stringify({ code: curCode, host: false, at: Date.now() })); } catch (e) {}
      setTimeout(() => sendAct('join', { name: me.name, emoji: me.emoji, avatar: me.avatar || '', role: 'player' }), 60);
    }
    if (isHost) return;
    let light = false;
    const applyPatch = p => {
      const prevGame = S && S.game;
      (p.del || []).forEach(k => delete S[k]);
      Object.assign(S, p.set || {});
      Object.entries(p.sub || {}).forEach(([k, sd]) => { S[k] = { ...(S[k] || {}), ...sd }; });
      mergeAnswerLists(prevGame, S.game);
      S.v = p.v; S.sentAt = p.sentAt;
      return !!p.light;
    };
    if (payload.__patch) {
      if (!S || payload.base !== S.v) {
        // v75: تصحيح وصل قبل سابقه لا يُرمى — يُحفظ ويُطبّق فور سد الفجوة،
        // وبالتوازي تُطلب حالة كاملة. رميه كان يخفي إجابة ثم تظهر التي بعدها.
        if (S && payload.base > S.v && payload.v > S.v) {
          if (!pendingPatches.some(p => p.v === payload.v)) pendingPatches.push(payload);
          pendingPatches.sort((a, b) => a.v - b.v);
          if (pendingPatches.length > 12) pendingPatches.splice(0, pendingPatches.length - 12);
        }
        requestFullSync(); return;
      }
      light = applyPatch(payload);
      while (pendingPatches.length && pendingPatches[0].base === S.v)
        light = applyPatch(pendingPatches.shift()) && light;
      for (let i = pendingPatches.length - 1; i >= 0; i--)
        if (pendingPatches[i].v <= S.v) pendingPatches.splice(i, 1);
      if (!pendingPatches.length) awaitingFull = false;
    } else {
      // حالة كاملة مطلوبة بعد فجوة تُقبل دائمًا (حتى لو رجع عدّاد المضيف بعد استعادة)
      if (S && payload.v <= S.v && !awaitingFull && payload.sessionId === S.sessionId && payload.phase === S.phase) {
        // v79: النسخة الأقدم تُدمج في الحالية ولا تستبدل قوائمها أبدًا؛
        // الاستبدال بعد الدمج كان يمسح تخمينًا ظهر ثم يعيده الذي بعده (تناوب).
        if (payload.game && S.game && payload.game.instanceId === S.game.instanceId)
          mergeAnswerLists(payload.game, S.game);
        return;
      }
      awaitingFull = false;
      const prevGame = S && S.game;
      S = payload;
      mergeAnswerLists(prevGame, S.game);
      while (pendingPatches.length && pendingPatches[0].base === S.v)
        applyPatch(pendingPatches.shift());
      for (let i = pendingPatches.length - 1; i >= 0; i--)
        if (pendingPatches[i].v <= S.v) pendingPatches.splice(i, 1);
      if (pendingPatches.length) requestFullSync(); // فجوة باقية: لا صمت ولا إجابة مخفية
    }
    if (S.game && S.game.instanceId && ui._lastInst !== S.game.instanceId) {
      if (ui._lastInst) seenRoundIds.add(ui._lastInst);
      priv = {}; clearWordRetry(); wordReq = { roundId: '', attempts: 0, timer: null };
      // ضربات الجولة السابقة تُمسح فور تغيّر الجولة عند الرسّام والمخمّنين
      resetDrawLocal((S.game && S.game.drawKey) || '');
      if (S.game && S.game.drawKey) ensureDrawRemoteKey(S.game.drawKey);
      else { drawRemote.key = ''; drawRemote.seq = 0; drawRemote.strokes = new Map(); drawRemote.img = ''; drawRemote.dirty = true; }
      // كلمة سبقت حالة جولتها تُطبّق الآن إن طابقتها، وغيرها يُرمى
      if (privPendingWord && S.game.actorId === me.id &&
          (validWordData(S.game, privPendingWord) ||
           (!privPendingWord.roundId && isActorRound(S.game) && Date.now() - (privPendingWord._at || 0) < 15000))) {
        priv.word = privPendingWord; ackSecret('word');
      }
      privPendingWord = null;
      if (privPendingCard && S.game.mech === 'out' &&
          (!privPendingCard.roundId || privPendingCard.roundId === S.game.instanceId)) {
        priv.card = privPendingCard; ackSecret('card');
      }
      privPendingCard = null;
    }
    if (S.game && S.game.instanceId) { ui._lastInst = S.game.instanceId; seenRoundIds.add(S.game.instanceId); }
    if (!isSpectator() && S.players && !S.players.some(p => p.id === me.id) && me.name.trim()) {
      // دخلت قبل إنشاء الغرفة/أثناء غياب المضيف: أعد الانضمام حتى تُسجَّل لاعبًا
      const nowJ = Date.now();
      if (!ui._lastJoinAt || nowJ - ui._lastJoinAt > 3000) { ui._lastJoinAt = nowJ;
        setTimeout(() => sendAct('join', { name: me.name, emoji: me.emoji, avatar: me.avatar || '', role: 'player' }), 50); }
    }
    if (S.game && S.game.sub === 'play' && !S.game.submitted.includes(me.id) &&
        answerLocal.sentAt && Date.now() - answerLocal.sentAt > 5000) answerLocal.lastKey = {};
    const wasPhase = ui._lastPhase;
    ui.waiting = false; clearTimerRef('joinWait'); ui.screen = 'room';
    if (payload.sentAt) clockOffset = payload.sentAt - Date.now();
    if ((S.phase === 'podium' || S.phase === 'board-podium' || S.phase === 'tournament-podium') && wasPhase !== S.phase) { confetti(); sndWin(); }
    ui._lastPhase = S.phase;
    if (S.lastFx && S.lastFx.id !== ui.lastFxId) { ui.lastFxId = S.lastFx.id; playFx(S.lastFx.kind); }
    // تحديث خفيف (عدّاد/تخمين/حضور): DOM موضعي، الكتابة والكيبورد لا يُلمسان
    if (!(light && updateLightDom())) render();
    else lastRenderSig = renderSig();
    if (amAnyHost() && ui._presenceRole !== 'cohost') { ui._presenceRole = 'cohost'; trackPresence(); }
    if (!isHost && !coHostIds().includes(me.id)) shadowHost = null; // أُزيل من المساعدين: تُمسح نسخة الحالة
    ensureSecret(); // صاحب الدور/البطاقة بلا سرّ؟ طلب صريح فوري + إعادات مجدولة
    const dg = currentDrawGame();
    if (dg && dg.drawKey && (drawRemote.key !== dg.drawKey || (dg.drawSeq || 0) > drawRemote.seq))
      requestDrawSnapshot();
  });
  channel.on('broadcast', { event: 'act' }, ({ payload }) => { if (gen === connGen && isHost) hostAction(payload); });
  channel.on('broadcast', { event: 'react' }, ({ payload }) => { if (gen === connGen) showReaction(payload); });
  channel.on('broadcast', { event: 'draw' }, ({ payload }) => { if (gen === connGen) applyDrawEvent(payload); });
  channel.on('broadcast', { event: 'STOP_ROUND' }, ({ payload }) => { if (gen === connGen) applyLettersStop(payload); });
  channel.on('broadcast', { event: 'hostctl' }, ({ payload }) => {
    if (gen !== connGen || !payload || isSpectator()) return;
    if (payload.kind === 'leaving' && S && payload.from === S.hostId && coHostIds().includes(me.id)) {
      ui.hostOnline = false;
      setTimeout(() => promoteSelf(false), 350); // أقدم مساعد متصل يترقى فورًا عند مغادرة صريحة
    }
  });
  channel.on('broadcast', { event: 'priv' }, ({ payload }) => {
    if (gen !== connGen) return;
    if (!isSpectator() && payload.to === me.id) {
      if (payload.kind === 'host-backup') {
        if (S && payload.from === S.hostId && coHostIds().includes(me.id) && payload.data && payload.data.S)
          shadowHost = payload.data;
        return;
      }
      if (payload.kind === 'word') { if (applyWordPriv(payload.data)) render(); return; }
      if (payload.kind === 'card') {
        const g = S && S.game, d = payload.data || {};
        if (g && g.mech === 'out' && (!d.roundId || d.roundId === g.instanceId)) {
          priv.card = d; privPendingCard = null; ackSecret('card'); render();
        } else if (!d.roundId || !seenRoundIds.has(d.roundId)) privPendingCard = d; // سبقت حالتها
        return;
      }
      priv[payload.kind] = payload.data;
      if (payload.kind === 'rescue') ackSecret('card');
      if (payload.kind === 'card-msg' && payload.data && payload.data.msg) {
        // رفض إجابة: رسالته وحدها مكان حالة الإرسال، بلا «تم الإرسال» ولا تنبيه عائم.
        // التوافق مع مضيف أقدم لا يوسم الرفض: أثناء تحقق العدّاد تُعامل كرفض.
        if (payload.data.answerReject) applyAnswerReject(payload.data.answerReject, payload.data.msg);
        else if (answerLocal.pending['ans-in']) applyAnswerReject('ans-in', payload.data.msg);
        else toast(payload.data.msg);
      }
      if (payload.kind === 'clue-error') applyAnswerReject('clue-in', ''); // الخطأ يظهر بسطره داخل التدفق
      if (payload.kind === 'kicked') { toast('أخرجك المضيف من الغرفة 🚪'); setTimeout(() => { try { localStorage.removeItem('mg-room'); } catch (e) {} location.href = location.pathname; }, 1200); }
      render(); }
  });
  channel.on('presence', { event: 'sync' }, () => {
    if (gen !== connGen) return;
    const pres = channel.presenceState();
    const present = new Set(Object.keys(pres));
    // شاشات العرض تُعدّ منفصلة للعرض فقط، ولا تدخل players أو عدّاد اللاعبين أبدًا
    const displays = Object.entries(pres).filter(([id, metas]) =>
      id !== me.id && (metas || []).some(m => m && (m.role === 'display' || m.isSpectator))).length;
    const returned = notePresence(present); // مهلة 12 ثانية قبل وسم أي لاعب «برا الموقع»
    if (!isHost) { // كشف غياب المضيف عند الضيف/التلفزيون
      const hostHere = !!(S && present.has(S.hostId));
      if (hostHere) {
        clearTimeout(hostOfflineTimer); hostOfflineTimer = null;
        clearTimeout(promoteTimer); promoteTimer = null;
        if (ui.hostOnline !== true) { ui.hostOnline = true; render(); return; }
      } else if (S && !hostOfflineTimer) {
        hostOfflineTimer = setTimeout(() => { hostOfflineTimer = null; ui.hostOnline = false; render();
          if (!isHost && ui.hostOnline === false) promoteSelf(false); }, HOST_GRACE_MS);
        schedulePromotion();
      }
      if (ui.presenceOpen) render(); else updatePresenceDom();
      return;
    }
    if (!S) return;
    let changed = returned;
    if ((S.displayCount || 0) !== displays) { S.displayCount = displays; changed = true; }
    if (changed && !maybeCompleteRound()) pushState();
    else updatePresenceDom();
  });
  channel.subscribe(async (status) => {
    if (gen !== connGen) return;
    setConnected(status === 'SUBSCRIBED');
    if (connected) {
      reconnectDelay = 800;
      ui._presenceRole = presenceRole(); await trackPresence();
      if (isHost) { pushState(true); hostDrawSnapshot('*'); }
      else if (isSpectator()) sendAct('sync', { role: 'display', isSpectator: true });
      else sendAct('join', { name: me.name, emoji: me.emoji, avatar: me.avatar || '', role: 'player' }); // join وحده يرد بحالة كاملة
      if (!isHost) requestDrawSnapshot(true); // إعادة اتصال: لقطة رسمة فورية
      ensureSecret(); // إعادة اشتراك/تحديث صفحة صاحب الدور: طلب سرّه صراحة
      const dg2 = currentDrawGame();
      if (dg2 && dg2.actorId === me.id && drawState.strokes.length && drawState.key === dg2.drawKey)
        sendAct('draw-resync', { key: dg2.drawKey, strokes: drawState.strokes.map(compactStroke) });
    } else if (!intentionalLeave && ['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)) {
      scheduleReconnect();
    }
    render();
  });
}
function scheduleReconnect() {
  if (reconnectTimer || intentionalLeave || !curCode) return;
  const delay = reconnectDelay; reconnectDelay = Math.min(8000, reconnectDelay * 2);
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    try { if (channel && sb) await sb.removeChannel(channel); } catch (e) {}
    if (!intentionalLeave && curCode) connect(curCode, isHost);
  }, delay);
}
let backupTimer = null;
function saveHostBackup(force) {
  if (!isHost || !S) return;
  const now = Date.now();
  const write = () => {
    backupTimer = null; lastBackupAt = Date.now();
    try {
      const strip = (k, v) => (typeof v === 'string' && v.length > 30000) ? '' : v;
      localStorage.setItem('mg-host-backup', JSON.stringify({ code: S.code, at: Date.now(), S, H }, strip));
    } catch (e) {}
  };
  if (force) { clearTimeout(backupTimer); write(); return; }
  // نسخة الاستعادة لا تستحق حجب اللمس/الكتابة: تُكتب في وقت خامل وبفاصل أوسع
  if (now - lastBackupAt < 2500 || backupTimer) {
    if (!backupTimer) backupTimer = setTimeout(() => {
      if (window.requestIdleCallback) requestIdleCallback(write, { timeout: 2000 }); else write();
    }, 2500 - (now - lastBackupAt));
    return;
  }
  if (window.requestIdleCallback) requestIdleCallback(write, { timeout: 2000 }); else write();
}
// بث خفيف: الحالة الكاملة كانت تُبث عند كل إجابة/تصويت/حضور (مع قائمة الأسئلة
// المستبعدة ولقطة الجولة وأسئلة المولّد وصورة الرسمة) فيعيد كل جهاز رسم الشاشة.
// الآن: نسخة مبثوثة نحيفة + فروقات (patch) للفعل الواحد، وتحديث DOM موضعي
// للعدّادات والتخمينات والحضور دون إعادة رسم ولا إزعاج للكتابة.
let lastSentView = null, lastSentV = 0, patchesSinceFull = 0, fullPushTimer = null;
function broadcastView() {
  const v = { ...S };
  v.excludedCount = (S.excludedQuestionIds || []).length;
  v.excludedQuestionIds = []; // العدّاد يكفي العملاء؛ القائمة عند المضيف فقط
  if (S.activeRoundSnapshot)
    v.activeRoundSnapshot = { title: S.activeRoundSnapshot.title || '', phase: S.activeRoundSnapshot.phase || '' };
  if (S.generated && S.generated.length)
    v.generated = S.generated.map(g => { const { prompts, ...rest } = g; return rest; });
  if (S.game && S.game.img) v.game = { ...S.game, img: null }; // الصورة تصل بحدث الرسمة/اللقطة
  // سجل النقاط عند المضيف وحده: يبث المجاميع الجاهزة فقط، فلا يحسب أي جوال لحاله
  // ولا يثقل كل patch بسجل يكبر مع الجولات.
  v.scoreLedger = []; v.gameLedgers = {}; // التفصيل النحيف scoreBreakdown يكفي الضيوف والتلفزيون
  if (S.tournament) v.tournament = { ...S.tournament, ledger: [] };
  if (S.board) v.board = { ...S.board, ledger: [] };
  return v;
}
const _isPlain = o => !!o && typeof o === 'object' && !Array.isArray(o);
function diffView(prev, cur) {
  const set = {}, sub = {}, del = [];
  const keys = new Set([...Object.keys(prev), ...Object.keys(cur)]);
  keys.forEach(k => {
    if (k === 'v' || k === 'sentAt') return;
    const a = prev[k], b = cur[k];
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (b === undefined) { del.push(k); return; }
    if (_isPlain(a) && _isPlain(b)) {
      const sd = {};
      new Set([...Object.keys(a), ...Object.keys(b)]).forEach(sk => {
        if (JSON.stringify(a[sk]) !== JSON.stringify(b[sk])) sd[sk] = b[sk] === undefined ? null : b[sk];
      });
      if (Object.keys(sd).length) sub[k] = sd;
    } else set[k] = b;
  });
  return { set, sub, del };
}
function isLightDiff(d, prev, cur) {
  if (d.del.length) return false;
  for (const k of Object.keys(d.set)) {
    if (k === 'displayCount' || k === 'rounds') continue;
    if (k === 'selected') {
      if (['letters','lettertrap','spotlie','hotpotato','hivemind'].includes(prev.selected) || ['letters','lettertrap','spotlie','hotpotato','hivemind'].includes(cur.selected)) return false; // بطاقة إعداداتها تظهر/تختفي
      continue;
    }
    if (k === 'players') {
      const a = prev.players || [], b = cur.players || [];
      if (a.length !== b.length) return false;
      const onlyOnline = b.every((p, i) => a[i] && a[i].id === p.id && a[i].name === p.name &&
        a[i].emoji === p.emoji && a[i].score === p.score && a[i].host === p.host);
      if (!onlyOnline) return false;
      continue;
    }
    return false;
  }
  for (const [k, sd] of Object.entries(d.sub)) {
    const ks = Object.keys(sd);
    if (k === 'game' && ks.every(x => ['submitted', 'guesses', 'clues'].includes(x))) continue;
    if (k === 'board' && ks.every(x => x === 'secretCount')) continue;
    if (k === 'buzzer') continue;
    return false;
  }
  return true;
}
// تحديث موضعي فقط: عدّاد الإجابات/التخمينات/التلميحات/الحضور/الجرس/الاختيار
function updateLightDom() {
  if (!S) return false;
  syncAnswerContext(); syncLettersContext(); syncSpotContext();
  document.querySelectorAll('[data-sent-for]').forEach(el => {
    const msg = answerLocal.sent[el.dataset.sentFor] || '';
    el.textContent = msg; el.hidden = !msg;
  });
  document.querySelectorAll('[data-letters-sent]').forEach(el => {
    el.hidden = lettersLocal.sentCtx !== lettersLocal.ctx;
  });
  const q = s => document.querySelector(s), qa = s => document.querySelectorAll(s);
  if (S.game) {
    const note = q('[data-submitted-note]');
    if (note) note.textContent = (S.game.mech === 'letters' || S.game.mech === 'spotlie' && S.game.sub === 'write' ? 'خلّص ' : S.game.mech === 'spotlie' ? 'صوّت ' : 'أجاب ') + S.game.submitted.length +
      ' من ' + eligibleIds().length + ' — الإجابات مخفية حتى الكشف 🔒';
    const lst = q('[data-letters-status]');
    if (lst && S.game.mech === 'letters') lst.innerHTML = lettersStatusHtml();
    const lstState = q('[data-letters-state]');
    if (lstState && S.game.mech === 'letters') {
      const pool = S.game.participants ? S.players.filter(p => S.game.participants.includes(p.id)) : S.players;
      const doneN = pool.filter(p => S.game.submitted.includes(p.id)).length;
      lstState.textContent = doneN ? 'انتهى ' + doneN + ' من ' + pool.length : 'في انتظار أول إرسال';
    }
    const sst = q('[data-spot-status]');
    if (sst && S.game.mech === 'spotlie') sst.innerHTML = spotStatusHtml();
    const hst = q('[data-hive-status]');
    if (hst && S.game.mech === 'hivemind') hst.innerHTML = hiveStatusHtml(S.game);
    const hotSt = q('[data-hot-status]');
    if (hotSt && S.game.mech === 'hotpotato') hotSt.innerHTML = hotStatusHtml(S.game);
    const vd = q('[data-vote-done]');
    if (vd && S.game.submitted.includes(me.id)) vd.hidden = false;
    const gz = q('[data-guesses]');
    if (gz) { const tmp = document.createElement('div');
      tmp.innerHTML = gz.hasAttribute('data-draw-guesses') ? drawGuessesHtml(S.game)
        : guessesHtml(S.game, gz.className.replace('card','').replace('guesses-card','').trim());
      if (tmp.firstElementChild) { gz.replaceWith(tmp.firstElementChild);
        const cs = document.querySelector('[data-draw-chat-scroll]');
        if (cs) cs.scrollTop = cs.scrollHeight; } }
    const cl = q('[data-clues]');
    if (cl) {
      const list = S.game.clues || [];
      cl.innerHTML = list.length ? list.map(c => '<div class="chip" style="margin:3px">' + esc(c) + '</div>').join('')
        : '<span class="muted">لسا ما وصل تلميح</span>';
    }
  }
  if (S.board) { const sc = q('[data-secret-count]'); if (sc) sc.textContent = S.board.secretCount; }
  const dc = q('[data-display-count]');
  if (dc) { dc.hidden = !(S.displayCount || 0); const n = dc.querySelector('.num'); if (n) n.textContent = S.displayCount || 0; }
  else if ((S.displayCount || 0) && S.phase === 'lobby') return false;
  updatePresenceDom();
  qa('[data-ready-count]').forEach(el => el.textContent = activePlayers().length);
  qa('[data-player-count]').forEach(el => el.textContent = S.players.length);
  if (S.game) qa('[data-vote-status]').forEach(el => {
    const done = (S.game.submitted || []).includes(el.dataset.voteStatus);
    el.textContent = done ? 'صوّت ✅' : 'ينتظر ⏳';
  });
  const bz = q('[data-buzzer]');
  if (bz) bz.innerHTML = buzzerHtml();
  else if (S.buzzer && S.buzzer.enabled && ['game', 'board'].includes(S.phase)) return false;
  qa('.game-card[data-game-id]').forEach(c => c.classList.toggle('sel', c.dataset.gameId === S.selected));
  const startBtn = q('[data-start-btn]');
  if (startBtn) {
    const g = gameDef(S.selected);
    startBtn.innerHTML = 'ابدأ «' + esc(g ? g.title : '') + '» — <span class="num" data-ready-count>' +
      activePlayers().length + '</span> جاهز';
    startBtn.disabled = !(g && activePlayers().length >= (g.min || 1));
  }
  qa('[data-rounds] button').forEach(b => b.classList.toggle('sel', Number(b.dataset.roundsVal) === S.rounds));
  qa('.rounds-value').forEach(el => el.textContent = S.rounds); // قيمة الجولات عند غير المضيف تتحدث لحظيًا
  if (document.querySelector('.vote-grid') && S.phase === 'game' &&
      S.players.some(p => p.online === false)) return false; // شبكة التصويت تتغير بالحضور
  return true;
}
function pushState(forceFull) {
  if (!isHost || !S) return;
  rebuildScoresFromLedger(); // المضيف وحده يشتق المجاميع من السجل قبل إرسالها للكل
  S.v++; S.sentAt = Date.now(); saveHostBackup();
  const view = broadcastView();
  let payload, light = false;
  if (!forceFull && lastSentView && patchesSinceFull < 24 &&
      view.phase === lastSentView.phase && view.code === lastSentView.code) {
    const d = diffView(lastSentView, view);
    light = isLightDiff(d, lastSentView, view);
    payload = { __patch: 1, base: lastSentV, v: S.v, sentAt: S.sentAt, light: light ? 1 : 0, ...d };
    patchesSinceFull++;
  } else { payload = view; patchesSinceFull = 0; }
  // نسخة عميقة للمقارنة التالية: الكائنات الحية تُعدّل في مكانها (submitted/guesses)
  lastSentView = JSON.parse(JSON.stringify(view)); lastSentV = S.v;
  if (channel && connected) channel.send({ type: 'broadcast', event: 'state', payload });
  scheduleHostSync(); // نسخة المساعدين تبقى حديثة للترقية
  if (light && updateLightDom()) { lastRenderSig = renderSig(); return; }
  render();
}
// طلبات مزامنة متزامنة (انضمام جماعي/إعادة اتصال) تُدمج في بث كامل واحد
function scheduleFullPush() {
  if (fullPushTimer) return;
  fullPushTimer = setTimeout(() => { fullPushTimer = null; pushState(true); }, 120);
}
let lastFullReqAt = 0, awaitingFull = false, fullSyncTimer = null, fullSyncTries = 0;
const pendingPatches = [];
// v75: دمج لا استبدال أعمى — أي تخمين/تلميح/إجابة عدّاد رآها هذا الجهاز
// في نفس الجولة تبقى ظاهرة حتى لو وصلت نسخة حالة أقدم أو فاتها تصحيح،
// فلا تختفي إجابة بالتناوب. الترتيب برقم تسلسل المضيف n إن وجد.
function mergeAnswerLists(prevGame, nextGame) {
  if (!prevGame || !nextGame || prevGame.instanceId !== nextGame.instanceId) return;
  const union = (a, b, keyFn) => {
    const seen = new Set((b || []).map(keyFn));
    const extra = (a || []).filter(x => !seen.has(keyFn(x)));
    return extra.length ? [...(b || []), ...extra] : (b || []);
  };
  if (Array.isArray(prevGame.guesses) || Array.isArray(nextGame.guesses)) {
    nextGame.guesses = union(prevGame.guesses, nextGame.guesses,
      x => x.id || (x.pid + '|' + x.text)).sort((x, y) => (x.n || 0) - (y.n || 0));
  }
  if (Array.isArray(prevGame.clues) || Array.isArray(nextGame.clues)) {
    const seen = new Set(nextGame.clues || []);
    const extra = (prevGame.clues || []).filter(c => !seen.has(c));
    if (extra.length) nextGame.clues = [...(nextGame.clues || []), ...extra];
  }
  if (Array.isArray(prevGame.submitted) && Array.isArray(nextGame.submitted))
    nextGame.submitted = [...new Set([...nextGame.submitted, ...prevGame.submitted])];
  if (prevGame.hot && nextGame.hot) {
    nextGame.hot.answers = union(prevGame.hot.answers, nextGame.hot.answers,
      x => x.id || (x.pid + '|' + x.key + '|' + x.text));
  }
}
function requestFullSync() {
  awaitingFull = true;
  const now = Date.now();
  if (now - lastFullReqAt >= 1000) {
    lastFullReqAt = now;
    sendAct('sync', isSpectator() ? { role: 'display', isSpectator: true } : {});
  }
  // v75: إن ضاعت الحالة الكاملة نفسها نعيد الطلب حتى تصل، لا طلب واحد ثم صمت
  if (!fullSyncTimer) {
    fullSyncTries = 0;
    fullSyncTimer = setInterval(() => {
      if (!awaitingFull || ++fullSyncTries > 8) {
        clearInterval(fullSyncTimer); fullSyncTimer = null; return;
      }
      lastFullReqAt = Date.now();
      sendAct('sync', isSpectator() ? { role: 'display', isSpectator: true } : {});
    }, 900);
  }
}
function sendAct(type, data = {}) {
  // شاشة العرض مستمع فقط: لا إجابة ولا تصويت ولا جرس ولا أي فعل لعب
  if (isSpectator() && type !== 'sync' && type !== 'draw-sync') return; // العرض يطلب لقطة رسمة فقط، لا أفعال لعب
  if (S && S.game && S.game.instanceId && data && data._inst == null && ['answer','vote','clue','rescue','letters-submit','letters-help','spot-submit','spot-vote','hot-answer'].includes(type)) data = { ...data, _inst: S.game.instanceId };
  const payload = { type, from: isSpectator() ? displayId : me.id,
    role: isSpectator() ? 'display' : (isHost ? 'host' : 'player'),
    isSpectator: isSpectator(), data };
  if (isHost) hostAction(payload);
  else if (channel) channel.send({ type: 'broadcast', event: 'act', payload });
}
// إرسال متفائل بالخلفية: حارس منع تكرار (نفس النص/الجولة)، timeout لكل محاولة،
// وretry هادئ عند تعثر الاتصال — نفس _mid في كل محاولة والمضيف يتجاهل المكرر.
function sendActReliable(type, data, dedupeKey) {
  if (isSpectator()) return Promise.resolve(false);
  const key = dedupeKey || (type + ':' + JSON.stringify(data));
  if (answerLocal.inFlight.has(key)) return answerLocal.inFlight.get(key);
  const payload = { ...data, _mid: uid() + '-' + Date.now().toString(36),
    ...(S && S.game && S.game.instanceId && data && data._inst == null ? { _inst: S.game.instanceId } : {}) };
  const delays = [0, 600, 1400, 3000];
  const attempt = n => new Promise(resolve => {
    const go = () => {
      if (isHost) { try { sendAct(type, payload); resolve(true); } catch (e) { resolve(false); } return; }
      if (!channel || !connected) { resolve(false); return; }
      let settled = false;
      const done = ok => { if (!settled) { settled = true; resolve(ok); } };
      const to = setTimeout(() => done(false), 3500); // timeout المحاولة
      try {
        const r = channel.send({ type: 'broadcast', event: 'act',
          payload: { type, from: me.id, role: 'player', isSpectator: false, data: payload } });
        if (r && typeof r.then === 'function')
          r.then(res => { clearTimeout(to); done(res === 'ok' || res == null); })
           .catch(() => { clearTimeout(to); done(false); });
        else { clearTimeout(to); done(true); }
      } catch (e) { clearTimeout(to); done(false); }
    };
    if (delays[n]) setTimeout(go, delays[n]); else go();
  });
  const job = (async () => {
    for (let n = 0; n < delays.length; n++) if (await attempt(n)) return true;
    return false;
  })();
  answerLocal.inFlight.set(key, job);
  job.then(() => { if (answerLocal.inFlight.get(key) === job) answerLocal.inFlight.delete(key); });
  return job;
}
function sendPriv(to, kind, data) {
  if (to === me.id) { priv[kind] = data; return; }
  if (channel) channel.send({ type: 'broadcast', event: 'priv', payload: { to, kind, data, from: me.id } });
}
function syncHomeInputs() { // تعبئة تلقائية/برمجية قد لا تطلق oninput فتبقى me.name فارغة رغم الحقل الممتلئ
  const n = document.getElementById('name-in'); if (n && n.value.trim()) me.name = n.value;
  const c = document.getElementById('code-in'); if (c && c.value.trim()) ui.code = c.value.trim().toUpperCase();
}
function createRoom(botCount) {
  syncHomeInputs();
  myRole = 'player'; me.role = 'player'; me.isSpectator = false; ui.tv = false;
  if (!me.name.trim()) { const n = document.getElementById('name-in'); if (n) n.focus(); return toast('اكتب اسمك أولًا'); }
  clearTimerRef('joinWait'); ui.waiting = false; ui.joinError = ''; // بقايا انضمام/رابط قديم لا تسبق الإنشاء
  saveIdentity();
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const code = Array.from({length: 4}, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  S = freshState(code); H = newHostSecrets(); priv = {}; lastSentView = null; patchesSinceFull = 0;
  if (botCount) for (let i = 0; i < botCount; i++) addBotPlayer(); // لعب فردي: كمبيوتر جاهز من أول لحظة
  try { localStorage.setItem('mg-room', JSON.stringify({ code, host: true, at: Date.now() })); } catch (e) {}
  ui.code = code; ui.screen = 'room'; saveHostBackup(true);
  connect(code, true); render();
}
function joinRoom() {
  syncHomeInputs();
  myRole = 'player'; me.role = 'player'; me.isSpectator = false; ui.tv = false;
  if (!me.name.trim()) return toast('اكتب اسمك أولًا');
  const code = ui.code.trim().toUpperCase();
  if (code.length !== 4) return toast('اكتب كود الغرفة من ٤ خانات');
  saveIdentity();
  try { localStorage.setItem('mg-room', JSON.stringify({ code, host: false, at: Date.now() })); } catch (e) {}
  S = null; ui.waiting = true; ui.joinError = '';
  connect(code, false); render();
  clearTimerRef('joinWait');
  timers.joinWait = setTimeout(() => { timers.joinWait = null; if (!S && ui.waiting) { ui.joinError = 'ما لقينا غرفة بهذا الكود — تأكد أن المضيف فاتح الغرفة ومتصل'; ui.waiting = false;
    try { localStorage.removeItem('mg-room'); } catch (e) {} cleanupRoomRuntime(); render(); } }, 6000);
}
function joinDisplay(codeArg) {
  const code = String(codeArg || ui.code || '').trim().toUpperCase();
  if (code.length !== 4) return toast('اكتب كود الغرفة من ٤ خانات');
  myRole = 'display'; me.role = 'display'; me.isSpectator = true; ui.tv = true; ui.code = code;
  priv = {}; S = null; ui.waiting = true; ui.joinError = ''; ui.screen = 'home';
  try { sessionStorage.setItem('mg-display-room', code); } catch (e) {}
  connect(code, false); render();
  clearTimerRef('joinWait');
  timers.joinWait = setTimeout(() => { timers.joinWait = null; if (!S && ui.waiting && isSpectator()) {
    ui.joinError = 'ما لقينا غرفة بهذا الكود — تأكد أن المضيف فاتح الغرفة ومتصل';
    ui.waiting = false; render(); } }, 6000);
}
function saveIdentity() { try { localStorage.setItem('mg-name', me.name); localStorage.setItem('mg-emoji', me.emoji); localStorage.setItem('mg-avatar', me.avatar || ''); } catch (e) {} queueCloudProfile(); }
function hasActiveRound() {
  return !!(S && (S.activeRoundSnapshot || ['game','board','board-setup'].includes(S.phase)));
}
function leaveRoom() {
  if (isSpectator()) { cleanupRoomRuntime();
    intentionalLeave = true;
    try { sessionStorage.removeItem('mg-display-room'); } catch (e) {}
    location.href = location.pathname; return;
  }
  if (isHost && !confirm(hasActiveRound()
    ? 'فيه جولة نشطة — مغادرتك كمضيف ' + (coHostIds().length ? 'تسلّم الغرفة لأقدم مساعد.' : 'توقف الغرفة على الجميع.') + ' متأكد؟'
    : 'مغادرتك كمضيف ' + (coHostIds().length ? 'تسلّم الغرفة لأقدم مساعد.' : 'تنهي الغرفة على الباقين.') + ' متأكد؟')) return;
  if (!isHost && hasActiveRound() && !confirm('فيه جولة نشطة — متأكد أنك تبي تغادر الغرفة؟')) return;
  if (isHost) finalizePlayedRound();
  const handingOver = isHost && coHostIds().length > 0;
  if (handingOver && channel && connected)
    channel.send({ type: 'broadcast', event: 'hostctl', payload: { kind: 'leaving', from: me.id } });
  cleanupRoomRuntime();
  intentionalLeave = true;
  try { localStorage.removeItem('mg-room'); if (isHost) localStorage.removeItem('mg-host-backup'); } catch (e) {}
  if (handingOver) setTimeout(() => { location.href = location.pathname; }, 400);
  else location.href = location.pathname;
}
function inviteLink() { return location.origin + location.pathname + '?room=' + (S ? S.code : ''); }
function tvLink() { return inviteLink() + '&mode=tv'; }
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else toast('ملء الشاشة غير مدعوم في هذا المتصفح');
  } catch (e) { toast('تعذر ملء الشاشة هنا — كبّر نافذة المتصفح يدويًا'); }
}
function savedRoom() { return cachedParse('mg-room', null); }
function hostBackup() { return cachedParse('mg-host-backup', null); }
function restoreHostRoom() {
  const bak = hostBackup();
  if (!bak || !bak.S || !bak.code) return toast('ما فيه غرفة مضيف محفوظة على هذا الجهاز');
  if (!me.name.trim()) return toast('اكتب اسمك أولًا');
  saveIdentity();
  S = bak.S; H = bak.H || newHostSecrets(); priv = {}; isHost = true; // قبل حفظ اللقطة وإلا رفضت الحفظ وضاعت الجولة
  if (!S.tournament) S.tournament = null;
  ensureStats();
  // الجولة الجارية تُحفظ كلقطة استئناف ونرجع للوبي بأمان
  if (['game','board','board-setup'].includes(S.phase)) {
    saveActiveSnapshot();
    S.phase = 'lobby'; S.game = null; S.board = null;
  }
  S.hostId = me.id; // تاج واحد فقط لصاحب hostId
  S.coHosts = (S.coHosts || []).filter(id => id !== me.id && S.players.some(p => p.id === id)).slice(0, 4);
  S.players.forEach(pl => { pl.host = pl.id === S.hostId; });
  const meP = playerById(me.id);
  if (meP) { meP.online = true; }
  rebuildScoresFromLedger(); // استعادة/تحديث: المجموع يُبنى من السجل لا يُزاد فوق القديم
  ui.screen = 'room';
  connect(bak.code, true); render();
  toast('استُعيدت غرفتك كمضيف — اللاعبون يقدرون يرجعون بنفس الكود 👑');
}
async function copyText(t, msg) {
  try { await navigator.clipboard.writeText(t); toast(msg || 'تم النسخ ✅'); }
  catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); const okCopy = document.execCommand('copy'); ta.remove(); toast(okCopy ? (msg || 'تم النسخ ✅') : 'تعذر النسخ — انسخ يدويًا'); }
}

// ---------- منطق المضيف: الأفعال ----------
function playerById(id) { return S.players.find(p => p.id === id); }
function activePlayers() { return S.players.filter(p => p.online !== false); }
function isBotId(id) { const p = S && S.players.find(x => x.id === id); return !!(p && p.bot); }
function botPlayers() { return S ? S.players.filter(p => p.bot) : []; }
function botBadge(p) { return p && p.bot ? '<span class="bot-badge">🤖 كمبيوتر</span>' : ''; }
function hostAction({ type, from, data }) {
  if (!S) return;
  if (type === 'join') {
    if (data && (data.role === 'display' || data.isSpectator)) { scheduleFullPush(); hostDrawSnapshot(from); return; }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(from || ''))) return; // معرّف مصطنع قد يحقن كودًا في onclick
    if ((S.banned || []).includes(from)) return; // مطرود لا يرجع بنفس الجهاز
    let p = playerById(from);
    const safeEmoji = EMOJIS.includes(data.emoji) ? data.emoji : '🙂';
    const safeName = String(data.name || 'لاعب').replace(/[<>&"']/g, '').trim().slice(0, 24) || 'لاعب';
    const safeAvatar = normalizeAvatar(data.avatar);
    if (!p) { p = { id: from, name: safeName, emoji: safeEmoji, avatar: safeAvatar, score: 0, host: false, online: true }; S.players.push(p); }
    else { p.name = safeName; p.emoji = safeEmoji; p.avatar = safeAvatar; p.online = true; }
    if (S.tournament && S.tournament.active) initTournamentPlayer(from);
    ensureExtras();
    if (S.teams.enabled && S.teams.assign[from] == null)
      S.teams.assign[from] = teamMembers(0).length <= teamMembers(1).length ? 0 : 1;
    pushState(true); // المنضم يحتاج الحالة كاملة قبل أي سرّ
    // إعادة إرسال الأسرار الخاصة لهذا اللاعب إن كانت الجولة جارية
    if (H.secret && H.secret.priv && H.secret.priv[from]) Object.entries(H.secret.priv[from]).forEach(([k, v]) => sendPriv(from, k, v));
    if (S.game && S.game.actorId === from) deliverRoundWord(); // تحديث صفحة صاحب الدور يعيد كلمته
    hostDrawSnapshot(from); // لاعب متأخر يستلم الرسمة كاملة فور دخوله
    return;
  }
  if (type === 'sync' || type === 'draw-sync') { scheduleFullPush(); hostDrawSnapshot(from);
    if (S.game && S.game.actorId === from) deliverRoundWord(); return; }
  if (type === 'request-round-word') { // REQUEST_ROUND_WORD من صاحب الدور وحده ولجولته الحالية
    const g = S.game;
    if (isActorRound(g) && from === g.actorId && (!data || !data.roundId || data.roundId === roundIdOf(g)))
      deliverRoundWord();
    return;
  }
  if (type === 'request-card') { // بطاقة «برا السالفة»/إنقاذ لم تصل صاحبها: إعادة إرسال له وحده
    const g = S.game;
    if (g && g.mech === 'out' && H.secret && H.secret.priv && H.secret.priv[from] &&
        (!data || !data.roundId || data.roundId === g.instanceId))
      Object.entries(H.secret.priv[from]).forEach(([k, v]) => sendPriv(from, k, v));
    return;
  }
  if (type === 'word-ack' || type === 'card-ack') { // تشخيص وصول السرّ عند المضيف
    const g = S.game; if (!g) return;
    if (type === 'word-ack' && from === g.actorId && !g.wordAck) { g.wordAck = true; pushState(); }
    if (type === 'card-ack' && g.mech === 'out') {
      g.cardAcks = g.cardAcks || [];
      if (!g.cardAcks.includes(from)) { g.cardAcks.push(from); pushState(); }
    }
    return;
  }
  // أي فعل لعب من جهاز ليس لاعبًا مسجلًا (شاشة عرض أو غريب) يُتجاهل بالكامل
  if (!playerById(from)) return;
  // إعادة محاولة الإرسال المتفائل تحمل نفس _mid: المكرر يُتجاهل حتى لا تتضاعف إجابة/تخمين
  if (data && data._mid) {
    H.seenMsgs = H.seenMsgs || {};
    const mk = from + ':' + data._mid;
    if (H.seenMsgs[mk]) return;
    H.seenMsgs[mk] = Date.now();
    const keys = Object.keys(H.seenMsgs);
    if (keys.length > 300) keys.slice(0, keys.length - 300).forEach(k => delete H.seenMsgs[k]);
  }
  if (type === 'mod') return modAction(from, data || {});
  if (type === 'card') return cardAction(from, data);
  if (type === 'buzz') {
    ensureStats();
    // حسم الجرس عند المضيف: أول ضغطة تصل من جولة الجرس الحالية تفوز وتقفل الباقين،
    // والضغطات المتأخرة من جولة سابقة (roundId قديم) تُتجاهل مهما كان طابعها الزمني
    if (data && data.roundId != null && S.buzzer.roundId != null && data.roundId !== S.buzzer.roundId) return;
    if (S.buzzer.enabled && S.buzzer.open && !S.buzzer.winnerId) {
      const p = playerById(from); if (!p) return;
      S.buzzer.winnerId = from; S.buzzer.winnerName = p.name; S.buzzer.winnerEmoji = p.emoji;
      S.buzzer.winnerAt = Date.now(); S.buzzer.winnerClientTs = (data && data.clientTs) || null;
      S.buzzer.open = false; pStat(from).buzz++;
      fx('buzz'); pushState();
    }
    return;
  }
  if (type === 'host-close-letters' && isAnyHostId(from) && S.game && S.game.mech === 'letters' && S.game.sub === 'play') {
    // إقفال مضيف: قفل عند الكل ثم جمع
    const p = playerById(from);
    S.game.stopRound = { stoppedBy: from, stoppedAt: Date.now(), roundId: S.game.roundId || '', name: p ? p.name : '', emoji: p ? p.emoji : '' };
    broadcastStopRound(S.game.stopRound); applyLettersStop(S.game.stopRound);
    return beginLettersCollect('host', from);
  }
  if (type === 'host-end-round' && isAnyHostId(from) && S.game &&
      (S.game.sub === 'play' || S.game.sub === 'boom' || (S.game.mech === 'spotlie' && ['write','vote'].includes(S.game.sub)))) {
    if (S.game.mech === 'spotlie' && S.game.sub === 'write') return beginSpotTurns();
    if (S.game.mech === 'spotlie' && S.game.sub === 'vote') return revealSpotTurn();
    if (S.game.mech === 'hotpotato') return finishHotRound('host-end');
    return revealRound();
  }
  if (type === 'bestdraw-vote') return bestDrawVoteAction(from, data || {});
  if (S.phase === 'game') return gameAction(type, from, data);
  if (S.phase === 'board') return boardAction(type, from, data);
}
// أفعال المضيفين (حتى 5): تمر بحسم الأساسي ما دام متصلًا، وبعد الترقية يحسم الجديد.
// قفل فوري roundId/actionId: أول اعتماد صحيح يقفل التعديل التلقائي، واليدوي للمضيفين فقط.
function hostKick(pid) {
  if (!S || pid === S.hostId) return false;
  S.banned = [...new Set([...(S.banned || []), pid])];
  S.coHosts = coHostIds().filter(id => id !== pid);
  sendPriv(pid, 'kicked', { msg: 'أخرجك المضيف من الغرفة' });
  removePlayerData(pid);
  if (!maybeCompleteRound()) pushState();
  scheduleHostSync(true);
  return true;
}
function hostCleanupAbsent() {
  if (!S) return 0;
  const absent = S.players.filter(p => p.online === false && p.id !== S.hostId);
  absent.forEach(p => { S.coHosts = coHostIds().filter(id => id !== p.id); removePlayerData(p.id); });
  if (absent.length && !maybeCompleteRound()) pushState();
  if (absent.length) scheduleHostSync(true);
  return absent.length;
}
function modAction(from, data) {
  if (!isHost || !S || !isAnyHostId(from)) return;
  H.modLocks = H.modLocks || {};
  const actionId = data.actionId || '';
  if (actionId && H.modLocks[actionId]) return; // نفس القرار لا ينفذ مرتين
  if (actionId) H.modLocks[actionId] = { from, at: Date.now() };
  const g = S.game;
  const rid = data.roundId || (g && (g.roundId || g.instanceId)) || '';
  const lockKey = data.action + ':' + rid;
  const reject = msg => { if (from !== me.id) sendPriv(from, 'card-msg', { msg }); else toast(msg); };
  switch (data.action) {
    case 'kick': hostKick(data.pid); return;
    case 'cleanup': hostCleanupAbsent(); return;
    case 'add-bot': {
      const bot = addBotPlayer();
      if (!bot) { reject('وصلت حد لاعبي الكمبيوتر (٧) 🤖'); return; }
      pushState(); scheduleHostSync(true); return;
    }
    case 'remove-bot': removeBotPlayer(data.pid); return;
    case 'set-bot-level':
      if (['easy','medium','hard'].includes(data.level)) { S.botLevel = data.level; ui.botLevel = data.level; try { localStorage.setItem('mg-bot-level', data.level); } catch (e) {} pushState(); scheduleHostSync(true); }
      return;
    case 'resync':
      scheduleFullPush(); hostDrawSnapshot('*');
      if (g && g.actorId) deliverRoundWord();
      if (H.secret && H.secret.priv) Object.entries(H.secret.priv).forEach(([pid, kinds]) =>
        Object.entries(kinds).forEach(([k, v]) => sendPriv(pid, k, v)));
      scheduleHostSync(true); return;
    case 'set-lettertrap': {
      if (S.phase !== 'lobby') return;
      const cfg = letterTrapCfg();
      if (['auto','manual'].includes(data.mode)) cfg.mode = data.mode;
      if (LETTER_POOL.includes(data.letter)) { cfg.letter = data.letter; cfg.mode = 'manual'; }
      if ([15,20,30].includes(Number(data.dur))) cfg.dur = Number(data.dur);
      pushState(); return;
    }
    case 'set-spotlie': {
      if (S.phase !== 'lobby') return;
      const cfg = spotLieCfg();
      if ((D.SPOTLIE_DOMAINS || []).some(d => d.id === data.domain)) cfg.domain = data.domain;
      if ([45,60,90].includes(Number(data.writeDur))) cfg.writeDur = Number(data.writeDur);
      if ([20,30,45].includes(Number(data.voteDur))) cfg.voteDur = Number(data.voteDur);
      pushState(); return;
    }
    case 'set-hotpotato': {
      if (S.phase !== 'lobby') return;
      const cfg = hotPotatoCfg();
      if ([10,15,20].includes(Number(data.dur))) cfg.dur = Number(data.dur);
      if (['out','points'].includes(data.penalty)) cfg.penalty = data.penalty;
      if ([2,3,5].includes(Number(data.points))) cfg.points = Number(data.points);
      pushState(); return;
    }
    case 'set-hivemind': {
      if (S.phase !== 'lobby') return;
      const cfg = hiveMindCfg();
      if ((D.HIVEMIND_CATS || []).some(c => c.id === data.cat)) cfg.cat = data.cat;
      if ([20,30,45].includes(Number(data.dur))) cfg.dur = Number(data.dur);
      pushState(); return;
    }
    case 'set-photoguess': {
      if (S.phase !== 'lobby') return;
      const cfg = photoGuessCfg();
      if ((D.PHOTO_CATS || []).some(c => c.id === data.cat)) cfg.cat = data.cat;
      if ([20,30,45].includes(Number(data.dur))) cfg.dur = Number(data.dur);
      pushState(); return;
    }
    case 'hot-decision': return hotDecisionAction(from, data);
    case 'hive-merge': return hiveMergeAction(from, data);
    case 'trap-decision': return trapDecisionAction(from, data);
    case 'spot-approve': return spotApproveAction(from, data);
    case 'spot-next': return spotNextAction(from, data);
    case 'approve': {
      if (!g || g.sub !== 'reveal') return reject('لا توجد نتيجة للاعتماد الآن');
      if (g.approvedBy) return reject('اعتُمدت النتيجة أصلًا — التعديل اليدوي للمضيفين فقط');
      if (H.modLocks[lockKey] && H.modLocks[lockKey].from !== from) return reject('سبقك مضيف آخر للاعتماد');
      H.modLocks[lockKey] = { from, at: Date.now() };
      g.approvedBy = from; g.approvedAt = Date.now(); pushState(); return;
    }
    case 'next': hostNext(); return;
    case 'select-game': if (S.phase === 'lobby' && gameDef(data.gameId)) { S.selected = data.gameId; pushState(); } return;
    case 'start-game': if (S.phase === 'lobby' && gameDef(data.gameId || S.selected)) startGame(data.gameId || S.selected); return;
    case 'set-rounds': if ([3,5,7].includes(data.n)) { S.rounds = data.n; pushState(); } return;
    case 'go-lobby': goToLobby(); return;
    case 'rematch': if (['podium','board-podium'].includes(S.phase) && S.lastGameId) startGame(S.lastGameId); return;
    case 'random-start': if (['podium','board-podium','lobby'].includes(S.phase)) hostRandomStart(data && data.exclude); return;
    case 'out-vote':
      if (g && g.mech === 'out' && g.sub === 'secret') {
        g.sub = 'vote'; g.submitted = []; g.dur = 30; g.endsAt = Date.now() + 30000; pushState();
      } return;
    case 'skip': {
      const skipKey = lockKey + (g && g.mech === 'spotlie' ? ':' + g.sub + ':' + ((g.spot && g.spot.turnId) || '')
        : g && g.mech === 'hotpotato' ? ':' + g.sub + ':' + ((g.hot && (g.hot.turnId || g.hot.lastBoomTurnId)) || '') : '');
      if (H.modLocks[skipKey]) return reject('تجاوز هذه الجولة نُفّذ أصلًا');
      H.modLocks[skipKey] = { from, at: Date.now() };
      if (S.phase === 'board' && S.board && S.board.open) { return boardAction('end-board', from, {}); }
      if (!g) return;
      if (g.sub === 'reveal') return hostNext();
      if (g.mech === 'letters' && g.sub === 'play') return beginLettersCollect('host', from);
      if (g.mech === 'letters' && g.sub === 'collect') return judgeLetters();
      if (g.mech === 'out' && g.sub === 'secret') return modAction(from, { action: 'out-vote' });
      if (g.mech === 'out' && g.sub === 'vote') return outVoteReveal();
      if (g.mech === 'out' && g.sub === 'rescue') return outFinal();
      if (g.mech === 'hotpotato' && g.sub === 'play') return hotSkipTurn(from, g.hot && g.hot.turnId);
      if (g.mech === 'hotpotato' && g.sub === 'boom') return advanceAfterBoom();
      if (g.mech === 'spotlie' && g.sub === 'write') return beginSpotTurns();
      if (g.mech === 'spotlie' && g.sub === 'vote') return revealSpotTurn();
      if (g.mech === 'spotlie' && g.sub === 'turn-reveal') {
        spotApproveAction(from, { turnId: g.spot && g.spot.turnId });
        return spotNextAction(from, { turnId: g.spot && g.spot.turnId });
      }
      return revealRound();
    }
    case 'teams-toggle': {
      ensureExtras();
      S.teams.enabled = !S.teams.enabled;
      if (S.teams.enabled) balanceTeams();
      pushState(); scheduleHostSync(true); return;
    }
    case 'teams-balance': ensureExtras(); if (S.teams.enabled) { balanceTeams(); pushState(); } return;
    case 'team-switch': {
      ensureExtras();
      if (!S.teams.enabled || !playerById(data.pid)) return;
      S.teams.assign[data.pid] = teamOf(data.pid) === 0 ? 1 : 0;
      pushState(); return;
    }
    case 'bestdraw-open': return bestDrawOpenAction(from);
    case 'bestdraw-close': return bestDrawCloseAction(from);
    case 'accept-guess': {
      if (!g || !['draw','forbidden','photoguess'].includes(g.mech) || g.sub !== 'play' || g.scored || g.winnerId) return;
      if (from === g.actorId) return reject('صاحب الدور ما يقبل التخمينات بنفسه');
      if (g.endsAt && Date.now() > g.endsAt + 1500) return reject('انتهى وقت الجولة');
      if (H.modLocks[lockKey]) return reject('قُبل تخمين لهذه الجولة أصلًا');
      const guess = (g.guesses || []).find(x => x.pid === data.pid && x.text === data.text);
      if (!guess || data.pid === g.actorId) return reject('التخمين غير موجود');
      H.modLocks[lockKey] = { from, at: Date.now() };
      const remain = Math.max(0, ((g.endsAt || Date.now()) - Date.now()) / 1000);
      guess.ok = true;
      g.winnerId = data.pid; g.winPts = g.mech === 'photoguess'
        ? Math.max(3, Math.round(3 + remain / (g.dur || 30) * 7))
        : 3 + Math.round(remain / (g.dur || 60) * 5);
      g.winnerAt = Date.now(); g.acceptedGuess = { text: data.text, by: from };
      return revealRound();
    }
  }
}
function setPriv(pid, kind, data) {
  H.secret.priv = H.secret.priv || {};
  H.secret.priv[pid] = H.secret.priv[pid] || {};
  H.secret.priv[pid][kind] = data;
  sendPriv(pid, kind, data);
}
function clearPrivAll() { H.secret.priv = {}; priv = {}; }

// ---------- إحصاءات الجلسة والألقاب وسجل الجلسات ----------
function ensureStats() {
  if (!S.stats) S.stats = { games: {}, cats: {}, players: {}, teams: {} };
  if (!S.buzzer) S.buzzer = { enabled: false, open: false, winnerId: null, winnerName: '', winnerEmoji: '' };
  return S.stats;
}
function statGame(id, title) { const st = ensureStats(); const g = st.games[id] || (st.games[id] = { title, count: 0 }); g.title = title; g.count++; }
function statCat(id, title) { const st = ensureStats(); const c = st.cats[id] || (st.cats[id] = { title, count: 0 }); c.title = title; c.count++; }
function pStat(pid) { const st = ensureStats(); return st.players[pid] || (st.players[pid] = { wins: 0, fast: 0, correct: 0, escapes: 0, buzz: 0 }); }
function tStat(name) { const st = ensureStats(); return st.teams[name] || (st.teams[name] = { cell500: 0, doubles: 0, steals: 0, bans: 0, correct: 0 }); }
function mostPlayedGame() {
  const st = ensureStats(); let best = null;
  Object.values(st.games).forEach(g => { if (!best || g.count > best.count) best = g; });
  return best;
}
function computeTitles(isBoard) {
  const st = ensureStats(), out = {};
  const award = (key, label, val, min) => { if (val >= (min || 1)) (out[key] = out[key] || []).push(label); };
  const maxOf = (obj, field) => Math.max(0, ...Object.values(obj).map(x => x[field] || 0));
  if (isBoard) {
    const m500 = maxOf(st.teams, 'cell500'), mD = maxOf(st.teams, 'doubles'),
          mS = maxOf(st.teams, 'steals'), mB = maxOf(st.teams, 'bans'), mC = maxOf(st.teams, 'correct');
    Object.entries(st.teams).forEach(([name, t]) => {
      if (t.cell500 && t.cell500 === m500) award(name, '🎯 صياد الـ500', t.cell500);
      if (t.doubles && t.doubles === mD) award(name, '👑 ملك الدبل', t.doubles);
      if (t.steals && t.steals === mS) award(name, '🦹 خبير السرقة', t.steals);
      if (t.bans && t.bans === mB) award(name, '🚫 صاحب الحرمان', t.bans);
      if (t.correct >= 3 && t.correct === mC) award(name, '🧠 موسوعة المجلس', t.correct);
    });
  } else {
    const mW = maxOf(st.players, 'wins'), mF = maxOf(st.players, 'fast'),
          mC = maxOf(st.players, 'correct'), mBz = maxOf(st.players, 'buzz');
    Object.entries(st.players).forEach(([pid, t]) => {
      if (t.wins >= 2 && t.wins === mW) award(pid, '🏆 بطل الجولات', t.wins);
      if (t.fast && t.fast === mF) award(pid, '⚡ أسرع يد', t.fast);
      if (t.correct >= 3 && t.correct === mC) award(pid, '🎯 قناص الإجابات', t.correct);
      if (t.escapes) award(pid, '🕵️ ملك التمويه', t.escapes);
      if (t.buzz && t.buzz === mBz) award(pid, '🔔 ملك الجرس', t.buzz);
    });
  }
  // لقب مرح لكل مشارك لم ينل لقب قمة، من ترتيبه وأدائه الفعلي
  if (isBoard && S.board) {
    const teams = [...S.board.teams].sort((a,b)=>b.score-a.score);
    teams.forEach((t,i)=>{ if(!out[t.name]) out[t.name]=[i===0?'🥇 نجم اللوحة':i===teams.length-1&&teams.length>1?'💪 روح ما تنكسر':'🎲 لاعب المجلس']; });
  } else if (S && S.players) {
    const sorted=[...S.players].sort((a,b)=>b.score-a.score);
    sorted.forEach((p,i)=>{ if(!out[p.id]) { const t=(st.players[p.id]||{});
      out[p.id]=[i===0?'🥇 نجم المجلس':(t.correct?'🎯 صياد الإجابات':(i===sorted.length-1&&sorted.length>1?'💪 روح ما تنكسر':'🎲 لاعب المجلس'))]; } });
  }
  return out;
}
function loadHistory() { const v = cachedParse('mg-history', []); return Array.isArray(v) ? v : []; }
let savedHistoryKey = '';
function saveSessionHistory(isBoard) {
  if (!S) return;
  const key = (S.sessionId || S.code) + ':' + (isBoard ? 'board' : 'games');
  if (savedHistoryKey === key) return; savedHistoryKey = key;
  const rows = isBoard && S.board
    ? [...S.board.teams].sort((a, b) => b.score - a.score).map(t => ({ name: t.name, emoji: t.emoji, score: t.score }))
    : [...S.players].sort((a, b) => b.score - a.score).map(p => ({ name: p.name, emoji: p.emoji, score: p.score }));
  if (!rows.length || rows.every(r => !r.score)) return;
  const hist = loadHistory().filter(h => h.id !== key);
  hist.unshift({ id: key, at: Date.now(), code: S.code, board: !!isBoard, rows,
    mostGame: (mostPlayedGame() || {}).title || (isBoard ? 'لوحة الأسئلة' : ''),
    cats: clone(ensureStats().cats) });
  try { localStorage.setItem('mg-history', JSON.stringify(hist.slice(0, 30))); } catch (e) {}
}
function historyHtml() {
  const hist = loadHistory();
  if (!hist.length) return '<div class="card center muted">لسا ما فيه جلسات محفوظة — العبوا جلسة وبتظهر هنا 🏆</div>';
  const wins = {}, cats = {};
  hist.forEach(h => {
    if (h.rows[0]) { const k = h.rows[0].emoji + ' ' + h.rows[0].name; wins[k] = (wins[k] || 0) + 1; }
    Object.values(h.cats || {}).forEach(c => cats[c.title] = (cats[c.title] || 0) + c.count);
  });
  const topWin = Object.entries(wins).sort((a, b) => b[1] - a[1])[0];
  const topCat = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
  return `<div class="card">
    ${topWin ? `<p>👑 <b>الأكثر فوزًا:</b> ${esc(topWin[0])} (<span class="num">${topWin[1]}</span> جلسة)</p>` : ''}
    ${topCat ? `<p>📚 <b>أكثر تصنيف مطلوب:</b> ${esc(topCat[0])} (<span class="num">${topCat[1]}</span> مرة)</p>` : ''}
    <h3>آخر الجلسات</h3>
    ${hist.slice(0, 10).map(h => `<div class="result-row"><div style="flex:1">
      <b>${h.board ? '🏆 سين جيم' : '🎲 ' + esc(h.mostGame || 'ألعاب المجلس')}</b>
      <div class="muted small">${new Date(h.at).toLocaleDateString('ar-SA')} — ${h.rows.map(r => `${r.emoji} ${esc(r.name)} (${fmtPts(r.score)})`).join('، ')}</div>
    </div></div>`).join('')}
  </div>`;
}

// ---------- سجل الجولات الملعوبة ومنع تكرار الأسئلة ----------
// PlayedRoundRecord: {id, roomCode, playedAt, gameMode, categories, categoryIds,
//   questionIds, winnerName, scoresSummary}
// يُحفظ على جهاز المضيف في localStorage، وتُزامن قائمة المعرّفات المستبعدة فقط
// عبر حالة الغرفة (S.excludedQuestionIds) دون أي نصوص إجابات.
const PLAYED_KEY = 'majlis_played_rounds_v1';
const USED_KEY = 'majlis_used_questions_v1';
const USED_IMPORT_ID = 'used-questions-import-v1';
const PLAYED_MAX = 100;
function hashId(str) {
  // تجزئة نص ثابتة (FNV-1a + djb2) — معرّف قصير مستقر بين النشرات ما دام النص ثابتًا
  let h1 = 0x811c9dc5, h2 = 5381;
  const t = String(str);
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = ((h2 << 5) + h2 + c) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + (h2 & 0xff).toString(16).padStart(2, '0');
}
const boardQid = (catId, q) => hashId('board|' + catId + '|' + q);
const gameQid = (prefix, item, idx) => hashId('game|' + prefix + '|' + idx + '|' + JSON.stringify(item));
function loadPlayedRounds() {
  const v = cachedParse(PLAYED_KEY, []); return Array.isArray(v) ? v : [];
}
function savePlayedRounds(list) {
  try { localStorage.setItem(PLAYED_KEY, JSON.stringify(list.slice(0, PLAYED_MAX))); } catch (e) {}
}
function loadUsedQuestionIds() {
  // صيغ محتملة للمفتاح القديم: مصفوفة معرّفات، أو كائنات {id}، أو خريطة معرّف->قيمة
  try {
    const v = cachedParse(USED_KEY, []);
    const raw = Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.keys(v) : []);
    return [...new Set(raw.map(x => typeof x === 'string' ? x : (x && (x.id || x.questionId || x.qid)) || '')
      .filter(Boolean).map(String))];
  } catch (e) { return []; }
}
let _excludedMemo = { key: '', val: [] };
function excludedQuestionIds() {
  const memoKey = (localStorage.getItem(PLAYED_KEY) || '').length + ':' +
    (localStorage.getItem(USED_KEY) || '').length + ':' +
    ((cachedParse(PLAYED_KEY, [])[0] || {}).id || '');
  if (_excludedMemo.key === memoKey && _excludedMemo.val.length) return _excludedMemo.val;
  const seen = new Set(), out = [];
  loadUsedQuestionIds().forEach(id => { if (!seen.has(id)) { seen.add(id); out.push(id); } });
  loadPlayedRounds().forEach(r => (r.questionIds || []).forEach(id => {
    if (!seen.has(id)) { seen.add(id); out.push(id); }
  }));
  _excludedMemo = { key: memoKey, val: out };
  return out;
}
// طيّ majlis_used_questions_v1 في سجل الجولات كجولة مستوردة واحدة حتى تُرفع للسحابة
// وتندمج عبر الأجهزة دون حذف أو تكرار؛ المفتاح المحلي يبقى نسخة احتياطية للاستبعاد.
function foldUsedQuestions() {
  const used = loadUsedQuestionIds();
  if (!used.length) return false;
  const list = loadPlayedRounds();
  const prev = list.find(r => r.id === USED_IMPORT_ID);
  const mergedIds = [...new Set([...(prev ? prev.questionIds || [] : []), ...used])];
  if (prev && mergedIds.length === (prev.questionIds || []).length) return false;
  const record = { id: USED_IMPORT_ID, roomCode: '', playedAt: Date.now(),
    gameMode: 'أسئلة سابقة مستوردة', categories: [], categoryIds: [],
    questionIds: mergedIds, winnerName: '', scoresSummary: '' };
  savePlayedRounds([record, ...list.filter(r => r.id !== USED_IMPORT_ID)]);
  return true;
}
function lastSeenMap() {
  // آخر ظهور لكل سؤال: السجل مرتب الأحدث أولًا، فنمشي من الأقدم للأحدث
  const map = {}; let seq = 0;
  loadUsedQuestionIds().forEach(id => { map[id] = 0; }); // الأقدم: تُعاد تدويرها أولًا عند النفاد
  [...loadPlayedRounds()].reverse().forEach(r => (r.questionIds || []).forEach(id => { map[id] = ++seq; }));
  return map;
}
function syncExcluded() { if (isHost && S) S.excludedQuestionIds = excludedQuestionIds(); }
function beginPlayedRound(gameMode, categories, categoryIds) {
  if (!isHost || !S || !H) return;
  H.currentRound = { id: uid() + Date.now().toString(36), roomCode: S.code, playedAt: Date.now(),
    gameMode, categories: categories || [], categoryIds: categoryIds || [],
    questionIds: [], winnerName: '', scoresSummary: '', deleted: false };
}
function scoresSummaryNow() {
  if (S && S.board && S.board.teams)
    return [...S.board.teams].sort((a, b) => b.score - a.score)
      .map(t => `${t.emoji} ${t.name}: ${fmtPts(t.score)}`).join('، ');
  if (S && S.players)
    return [...S.players].sort((a, b) => b.score - a.score)
      .map(p => `${p.emoji} ${p.name}: ${fmtPts(p.score)}`).join('، ');
  return '';
}
function upsertPlayedRound(winnerName) {
  const cur = H && H.currentRound;
  if (!isHost || !cur || cur.deleted || !cur.questionIds.length) return;
  if (winnerName) cur.winnerName = winnerName;
  cur.scoresSummary = scoresSummaryNow();
  const record = { id: cur.id, roomCode: cur.roomCode, playedAt: cur.playedAt,
    gameMode: cur.gameMode, categories: cur.categories, categoryIds: cur.categoryIds,
    questionIds: [...cur.questionIds], winnerName: cur.winnerName || '',
    scoresSummary: cur.scoresSummary || '' };
  const list = loadPlayedRounds().filter(r => r.id !== cur.id);
  list.unshift(record);
  savePlayedRounds(list);
  syncExcluded();
  queueCloudRound(record.id); // تُرفع لحساب المضيف إن كان مسجلًا (محليًا أولًا دائمًا)
}
// تسجيل سؤال ظهر فعليًا (خانة فُتحت / عنصر لعبة عُرض) وحفظ الجولة فورًا
function registerQuestion(qid) {
  const cur = H && H.currentRound;
  if (!cur || !qid) return;
  if (!cur.questionIds.includes(qid)) cur.questionIds.push(qid);
  upsertPlayedRound();
}
function finalizePlayedRound(winnerName) { upsertPlayedRound(winnerName); }
function playedRoundsHtml() {
  const list = loadPlayedRounds();
  if (!list.length)
    return '<div class="card center muted">لسا ما فيه جولات محفوظة — أول جولة تلعبونها بتتسجل هنا، وأسئلتها ما تتكرر بعدها 🚫🔁</div>';
  return `<div class="card">
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">الجولات السابقة (<span class="num">${list.length}</span>)</h3>
      <button class="tool-btn" style="color:#FF8A94" onclick="MG.clearPlayedRounds()">🗑️ مسح سجل الجولات</button>
    </div>
    <p class="muted small">أسئلة هذه الجولات مستبعدة تلقائيًا من الجولات الجاية حتى تنفد فيُعاد تدوير الأقدم. ${authUser ? 'السجل محفوظ في حسابك ومتزامن عبر أجهزتك ☁️' : 'السجل على هذا الجهاز — سجّل دخولك لحفظه عبر أجهزتك ☁️'}</p>
    ${list.map(r => `<div class="result-row played-row">
      <div style="flex:1">
        <b>${esc(r.gameMode || 'لعبة')}</b>
        ${r.winnerName ? `<span class="badge amber">🏆 ${esc(r.winnerName)}</span>` : ''}
        <div class="muted small">${new Date(r.playedAt).toLocaleString('ar-SA')}
          ${r.roomCode ? `· غرفة <span class="num">${esc(r.roomCode)}</span>` : ''}
          · <span class="num">${(r.questionIds || []).length}</span> سؤال</div>
        ${(r.categories || []).length ? `<div class="muted small">التصنيفات: ${r.categories.map(esc).join('، ')}</div>` : ''}
        ${r.scoresSummary ? `<div class="muted small">${esc(r.scoresSummary)}</div>` : ''}
      </div>
      <button class="tool-btn" onclick="MG.deletePlayedRound('${esc(r.id)}')">حذف جولة</button>
    </div>`).join('')}
  </div>`;
}


// ---------- حساب اختياري ومزامنة سحابية (Supabase Auth) ----------
// Guest-First: اللعب كضيف كامل دون حساب. عند تسجيل الدخول تُدمج البيانات
// المحلية (سجل الجولات + الحزم الخاصة + الملف) مع السحابة دون حذف أو تكرار،
// وتصبح السحابة المصدر الأساسي مع نسخة محلية احتياطية تعمل دون اتصال.
// الجداول وسياسات RLS في supabase-auth.sql — إن لم تُنشأ بعد يبقى كل شيء محليًا بهدوء.
let authUser = null, authProfile = null, cloudState = 'guest', cloudSyncing = false, cloudFlushTimer = null;
let cloudSyncQueued = false, cloudRetryTimer = null, cloudRetryDelay = 3000;
function ensureSb() {
  if (!sb && window.supabase && window.MG_CONFIG)
    sb = window.supabase.createClient(window.MG_CONFIG.SUPABASE_URL, window.MG_CONFIG.SUPABASE_ANON_KEY,
      { auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true } });
  return sb;
}
function authDisplayName() {
  return (authProfile && authProfile.nickname) || me.name ||
    (authUser && authUser.user_metadata && (authUser.user_metadata.display_name || authUser.user_metadata.full_name || authUser.user_metadata.name)) ||
    (authUser && authUser.email ? authUser.email.split('@')[0] : 'لاعب المجلس');
}
function authAvatar() {
  return (authProfile && authProfile.avatar_url) ||
    (authUser && authUser.user_metadata && (authUser.user_metadata.avatar_url || authUser.user_metadata.picture)) || '';
}
function cloudStatusText() {
  if (!authUser) return '';
  if (cloudSyncing) return '☁️ جارٍ المزامنة';
  // «نشطة» فقط بعد نجاح فعلي لاستعلام/رفع؛ أي فشل = وضع محلي بصمت تام
  if (cloudState !== 'ok') return '☁️ وضع محلي';
  const pend = loadCloudPending();
  if (pend.rounds.length || pend.packs.length || pend.delRounds.length || pend.clearRounds || pend.profile)
    return '☁️ مزامنة نشطة · بانتظار الرفع';
  return '☁️ مزامنة نشطة';
}
// قائمة انتظار الرفع: تُحفظ محليًا حتى لا يضيع شيء عند انقطاع الاتصال
const CLOUD_PENDING_KEY = 'mg-cloud-pending-v1';
function loadCloudPending() {
  try { const v = cachedParse(CLOUD_PENDING_KEY, {});
    return { rounds: v.rounds || [], packs: v.packs || [], delRounds: v.delRounds || [],
      clearRounds: !!v.clearRounds, profile: !!v.profile }; }
  catch (e) { return { rounds: [], packs: [], delRounds: [], clearRounds: false, profile: false }; }
}
function saveCloudPending(p) { try { localStorage.setItem(CLOUD_PENDING_KEY, JSON.stringify(p)); } catch (e) {} }
function queueCloudRound(id) {
  const p = loadCloudPending();
  if (!p.rounds.includes(id)) p.rounds.push(id);
  p.delRounds = p.delRounds.filter(x => x !== id);
  saveCloudPending(p); scheduleCloudFlush();
}
function queueCloudPack(id) {
  const p = loadCloudPending();
  if (!p.packs.includes(id)) p.packs.push(id);
  saveCloudPending(p); scheduleCloudFlush();
}
function queueCloudDeleteRound(id) {
  const p = loadCloudPending();
  p.rounds = p.rounds.filter(x => x !== id);
  if (!p.delRounds.includes(id)) p.delRounds.push(id);
  saveCloudPending(p); scheduleCloudFlush();
}
function queueCloudClearRounds() {
  const p = loadCloudPending();
  p.rounds = []; p.delRounds = []; p.clearRounds = true;
  saveCloudPending(p); scheduleCloudFlush();
}
function queueCloudProfile() {
  const p = loadCloudPending(); p.profile = true;
  saveCloudPending(p); scheduleCloudFlush();
}
function scheduleCloudFlush() {
  if (!authUser) return; // كضيف: كل شيء محلي فقط
  clearTimeout(cloudFlushTimer);
  cloudFlushTimer = setTimeout(() => flushCloudPending(), 1200);
}
const isMissingTable = err => !!err && (err.code === '42P01' || err.code === 'PGRST205' || err.status === 404 ||
  /does not exist|schema cache|Could not find the table/i.test(err.message || ''));
// إعادة محاولة تلقائية متدرجة: إن سجّل الدخول قبل إنشاء الجداول أو تأخر تحديث مخطط
// PostgREST، لا تعلق الحالة على وضع الانتظار — تُعاد المزامنة حتى تنجح فعليًا
function scheduleCloudRetry() {
  if (!authUser || cloudRetryTimer) return;
  const delay = cloudRetryDelay; cloudRetryDelay = Math.min(60000, cloudRetryDelay * 2);
  cloudRetryTimer = setTimeout(() => { cloudRetryTimer = null; if (authUser && cloudState !== 'ok') syncCloud(); }, delay);
}
function cloudOk() { cloudState = 'ok'; cloudRetryDelay = 3000; clearTimeout(cloudRetryTimer); cloudRetryTimer = null; }
// تحويلات محلي <-> سحابة. مفتاح الدمج الثابت: id المحلي = client_key بالسحابة
const roundToCloud = r => ({ user_id: authUser.id, client_key: r.id, room_code: r.roomCode || null,
  game_mode: r.gameMode || '', categories: r.categories || [], category_ids: r.categoryIds || [],
  question_ids: r.questionIds || [], winner_name: r.winnerName || null,
  scores_summary: r.scoresSummary || null, played_at: new Date(r.playedAt || Date.now()).toISOString() });
const roundFromCloud = r => ({ id: r.client_key, roomCode: r.room_code || '',
  playedAt: Date.parse(r.played_at) || Date.now(), gameMode: r.game_mode || '',
  categories: r.categories || [], categoryIds: r.category_ids || [],
  questionIds: r.question_ids || [], winnerName: r.winner_name || '', scoresSummary: r.scores_summary || '' });
const packToCloud = pk => ({ user_id: authUser.id, client_key: pk.id, name: pk.title, questions: pk.qs || [] });
const packFromCloud = r => ({ id: r.client_key, title: r.name || 'حزمة خاصة', qs: r.questions || [] });
// دمج دون تكرار: نفس الجولة من جهازين تتحد، وأسئلتها تُجمع (اتحاد) حتى لا يرجع سؤال ملعوب
function mergePlayedRounds(local, cloud) {
  const byId = new Map();
  [...(cloud || []), ...(local || [])].forEach(r => {
    if (!r || !r.id) return;
    const prev = byId.get(r.id);
    if (!prev) { byId.set(r.id, { ...r, questionIds: [...new Set(r.questionIds || [])] }); return; }
    const newer = (r.playedAt || 0) >= (prev.playedAt || 0) ? r : prev;
    byId.set(r.id, { ...prev, ...newer,
      questionIds: [...new Set([...(prev.questionIds || []), ...(r.questionIds || [])])],
      categories: (newer.categories || []).length ? newer.categories : prev.categories,
      categoryIds: (newer.categoryIds || []).length ? newer.categoryIds : prev.categoryIds,
      winnerName: newer.winnerName || prev.winnerName || '',
      scoresSummary: newer.scoresSummary || prev.scoresSummary || '',
      playedAt: Math.max(prev.playedAt || 0, r.playedAt || 0) });
  });
  return [...byId.values()].sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0)).slice(0, PLAYED_MAX);
}
function mergeCustomPacks(local, cloud) {
  const byId = new Map();
  [...(local || []), ...(cloud || [])].forEach(pk => { if (pk && pk.id) byId.set(pk.id, pk); });
  return [...byId.values()];
}
function localProfileTotals() {
  let wins = 0, points = 0;
  loadHistory().forEach(h => (h.rows || []).forEach((r, i) => {
    if (me.name && r.name === me.name) { points += r.score || 0; if (i === 0) wins++; }
  }));
  return { wins, points };
}
async function pushCloudProfile(signal) {
  if (!authUser || !ensureSb()) return { error: null };
  const totals = localProfileTotals();
  const row = { id: authUser.id,
    nickname: me.name || authDisplayName(),
    emoji: me.emoji || (authProfile && authProfile.emoji) || '🦁',
    avatar_url: authAvatar() || null,
    total_wins: Math.max(totals.wins, (authProfile && authProfile.total_wins) || 0),
    total_points: Math.max(totals.points, (authProfile && authProfile.total_points) || 0),
    updated_at: new Date().toISOString() };
  const { data, error } = await withSignal(sb.from('profiles').upsert(row, { onConflict: 'id' }).select().single(), signal);
  if (!error && data) authProfile = data;
  return { error };
}
// التحقق الفعلي من الجلسة قبل أي عملية سحابة (لا اعتماد على جلسة محلية قديمة)
async function verifyCloudUser() {
  if (!authUser || !ensureSb()) return false;
  try {
    const { data, error } = await sb.auth.getUser();
    if (error || !data || !data.user) return false;
    authUser = data.user;
    return true;
  } catch (e) { return false; }
}
// مزامنة كاملة: اسحب السحابة، ادمج مع المحلي دون حذف، احفظ محليًا، ثم ارفع المدمج
async function syncCloud() {
  if (!authUser || !ensureSb()) return;
  if (cloudSyncing) { cloudSyncQueued = true; return; }
  cloudSyncing = true; render();
  abortCloud(); cloudAbort = newAbort();
  const signal = cloudAbort && cloudAbort.signal;
  try {
    if (!(await verifyCloudUser())) throw new Error('cloud-session-unverified');
    foldUsedQuestions(); // دمج majlis_used_questions_v1 قبل الدمج مع السحابة
    const [prof, rounds, packs] = await Promise.all([
      withSignal(sb.from('profiles').select('*').eq('id', authUser.id).maybeSingle(), signal),
      withSignal(sb.from('played_rounds').select('*').eq('user_id', authUser.id)
        .order('played_at', { ascending: false }).limit(PLAYED_MAX), signal),
      withSignal(sb.from('custom_packs').select('*').eq('user_id', authUser.id), signal),
    ]);
    const err = prof.error || rounds.error || packs.error;
    if (err) throw err;
    if (prof.data) {
      authProfile = prof.data;
      if (!me.name && prof.data.nickname) me.name = prof.data.nickname;
      if (prof.data.emoji && !localStorage.getItem('mg-emoji')) me.emoji = prof.data.emoji;
      saveIdentity();
    }
    const pendDel = loadCloudPending();
    let cloudRounds = (rounds.data || []).map(roundFromCloud);
    if (pendDel.clearRounds) cloudRounds = [];
    else if (pendDel.delRounds.length) cloudRounds = cloudRounds.filter(r => !pendDel.delRounds.includes(r.id));
    const mergedRounds = mergePlayedRounds(loadPlayedRounds(), cloudRounds);
    savePlayedRounds(mergedRounds);
    const mergedPacks = mergeCustomPacks(loadCustomPacks(), (packs.data || []).map(packFromCloud));
    saveCustomPacks(mergedPacks);
    syncExcluded();
    if (mergedRounds.length) {
      const up = await withSignal(sb.from('played_rounds')
        .upsert(mergedRounds.map(roundToCloud), { onConflict: 'user_id,client_key' }), signal);
      if (up.error) throw up.error;
    }
    if (mergedPacks.length) {
      const up = await withSignal(sb.from('custom_packs')
        .upsert(mergedPacks.map(packToCloud), { onConflict: 'user_id,client_key' }), signal);
      if (up.error) throw up.error;
    }
    const pp = await pushCloudProfile(signal);
    if (pp.error) throw pp.error;
    const pend = loadCloudPending();
    pend.rounds = []; pend.packs = []; pend.profile = false; // المدمج رُفع كله
    saveCloudPending(pend);
    cloudOk(); // نجاح فعلي للسحب والرفع معًا
    if (isHost && S) pushState(); else render();
    await flushCloudPending(true); // حذف/مسح معلّق من قبل تسجيل الدخول
  } catch (e) {
    if (isAbortErr(e)) { /* أُلغيت لتبديل شاشة/خروج: المعلّق محفوظ ويُعاد لاحقًا دون حالة خطأ */
      if (authUser) scheduleCloudFlush();
    } else {
      cloudState = isMissingTable(e) ? 'tables-missing' : 'error';
      scheduleCloudRetry();
    }
  } finally { cloudSyncing = false; render();
    if (cloudSyncQueued) { cloudSyncQueued = false; clearTimerRef('cloudKick');
      timers.cloudKick = setTimeout(() => { timers.cloudKick = null; syncCloud(); }, 0); } }
}
// رفع التغييرات المعلقة فقط (جولة/حزمة جديدة، حذف، مسح، ملف) — فشلها لا يوقف اللعب
async function flushCloudPending(force) {
  if (!authUser || !ensureSb() || (cloudSyncing && !force)) return;
  // المزامنة السحابية لا تنافس اللعب على الشبكة/الخيط: تُؤجّل لما بعد الجولة
  if (!force && S && ['game', 'board'].includes(S.phase)) {
    clearTimeout(cloudFlushTimer);
    cloudFlushTimer = setTimeout(() => flushCloudPending(), 15000);
    return;
  }
  if (!force && !(await verifyCloudUser())) { scheduleCloudRetry(); return; } // صمت: المعلّق محفوظ محليًا
  const pend = loadCloudPending();
  if (!pend.rounds.length && !pend.packs.length && !pend.delRounds.length && !pend.clearRounds && !pend.profile) {
    if (cloudState !== 'ok' && !cloudSyncing) syncCloud(); // فحص فعلي بدل بقاء حالة قديمة معلقة
    return;
  }
  abortCloud(); cloudAbort = newAbort();
  const signal = cloudAbort && cloudAbort.signal;
  try {
    if (pend.clearRounds) {
      const { error } = await withSignal(sb.from('played_rounds').delete().eq('user_id', authUser.id), signal);
      if (error) throw error;
      pend.clearRounds = false;
    }
    if (pend.delRounds.length) {
      const { error } = await withSignal(sb.from('played_rounds').delete()
        .eq('user_id', authUser.id).in('client_key', pend.delRounds), signal);
      if (error) throw error;
      pend.delRounds = [];
    }
    if (pend.rounds.length) {
      const local = loadPlayedRounds().filter(r => pend.rounds.includes(r.id));
      if (local.length) {
        const { error } = await withSignal(sb.from('played_rounds')
          .upsert(local.map(roundToCloud), { onConflict: 'user_id,client_key' }), signal);
        if (error) throw error;
      }
      pend.rounds = [];
    }
    if (pend.packs.length) {
      const local = loadCustomPacks().filter(pk => pend.packs.includes(pk.id));
      if (local.length) {
        const { error } = await withSignal(sb.from('custom_packs')
          .upsert(local.map(packToCloud), { onConflict: 'user_id,client_key' }), signal);
        if (error) throw error;
      }
      pend.packs = [];
    }
    if (pend.profile) {
      const pp = await pushCloudProfile(signal);
      if (pp.error) throw pp.error;
      pend.profile = false;
    }
    saveCloudPending(pend);
    if (cloudState !== 'ok') { cloudOk(); render(); }
  } catch (e) {
    saveCloudPending(pend); // تبقى معلقة وتُعاد عند عودة الاتصال/الدخول
    if (!isAbortErr(e)) {
      cloudState = isMissingTable(e) ? 'tables-missing' : 'error';
      scheduleCloudRetry();
    }
  }
}
// معالج رجوع تأكيد البريد: /auth/callback?code=... (PKCE) أو جلسة بالهاش،
// وكود رابط البريد الراجع للرئيسية يُعالج بنفس الطريق.
// يُستبدل الكود بالجلسة مرة واحدة، يُنظّف العنوان، وتظهر بطاقة الحساب
// وتندمج البيانات المحلية مع السحابة. أي فشل: رسالة هادئة داخل نافذة
// الدخول دون حجب «العب كضيف»، ولا توست بمنتصف الشاشة.
let authCallbackDone = false;
// رسالة عربية هادئة عند فشل رجوع رابط البريد، داخل النافذة فقط.
function authErrorMsg(e) {
  const raw = String((e && (e.code || e.error_code || e.message || e.error_description || e.error)) || e || '').toLowerCase();
  if (/expired|invalid.*(code|token|otp)|otp_expired/.test(raw))
    return 'انتهت صلاحية رابط الدخول — اطلب رابطًا جديدًا ببريدك، أو العب كضيف 🎲';
  return 'ما اكتمل الدخول بالبريد — اطلب رابطًا جديدًا، أو العب كضيف 🎲';
}
// أخطاء البريد وكلمة المرور بالعربي داخل النافذة فقط.
function authPasswordErrorMsg(e, signup) {
  const raw = String((e && (e.code || e.error_code || e.message || e.error_description || e.error)) || e || '').toLowerCase();
  if (/already registered|already exists|user_already_exists|email_exists/.test(raw))
    return 'هذا البريد مسجل مسبقًا — سجل دخولك بكلمة المرور';
  if (/password.*(at least|too short|weak|6)|weak_password/.test(raw))
    return 'كلمة المرور لازم تكون ٦ أحرف على الأقل';
  if (/invalid.*email|email.*invalid|validation_failed/.test(raw))
    return 'اكتب بريدًا إلكترونيًا صحيحًا ✉️';
  if (/email not confirmed|not confirmed/.test(raw))
    return 'أكّد بريدك أولًا من الرابط اللي وصلك، ثم سجل دخولك';
  if (/invalid login credentials|invalid_credentials/.test(raw))
    return 'البريد أو كلمة المرور غير صحيحة — تأكد وحاول مرة ثانية';
  if (/rate limit|too many/.test(raw))
    return 'محاولات كثيرة بسرعة — انتظر شوي وحاول مرة ثانية';
  return signup ? 'ما قدرنا ننشئ الحساب الآن — تأكد من بياناتك وحاول مرة ثانية، أو العب كضيف 🎲'
    : 'ما قدرنا نسجل دخولك الآن — تأكد من بياناتك وحاول مرة ثانية، أو العب كضيف 🎲';
}
// next آمن: مسار داخلي فقط (لا روابط خارجية ولا // ولا حلقة callback).
function safeNextPath(v) {
  const s = String(v || '').trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\') || /[\u0000-\u001f]/.test(s)) return null;
  if (/^\/auth\/callback\/?([?#]|$)/.test(s)) return null;
  return s;
}
async function handleAuthCallback() {
  if (authCallbackDone || !ensureSb()) return false;
  const q = new URLSearchParams(location.search);
  const h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  const code = q.get('code');
  const err = q.get('error_description') || q.get('error') || h.get('error_description') || h.get('error');
  const accessToken = h.get('access_token'), refreshToken = h.get('refresh_token');
  const isRecovery = h.get('type') === 'recovery' || q.get('type') === 'recovery';
  const isCallback = /\/auth\/callback\/?$/.test(location.pathname);
  if (!isCallback && !code && !err && !accessToken) return false;
  authCallbackDone = true;
  const next = safeNextPath(q.get('next') || h.get('next'));
  const cleanUrl = () => {
    if (isCallback || next) { history.replaceState(null, '', next || '/'); return; }
    q.delete('code'); q.delete('state'); q.delete('error'); q.delete('error_description'); q.delete('next');
    const rest = q.toString();
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : ''));
  };
  const fail = (e) => {
    cleanUrl();
    ui.authOpen = true; ui.authBusy = false;
    ui.authMsg = authErrorMsg(e || err);
    renderSheet(); render();
  };
  if (err && !code && !accessToken) { fail(); return true; }
  try {
    let session = null;
    if (code) {
      const { data, error } = await sb.auth.exchangeCodeForSession(code);
      if (error) throw error;
      session = data && data.session;
    } else if (accessToken && refreshToken) {
      const { data, error } = await sb.auth.setSession(
        { access_token: accessToken, refresh_token: refreshToken });
      if (error) throw error;
      session = data && data.session;
    } else if (isCallback) {
      // رجوع بلا كود/جلسة (رفض أو رابط قديم): إن وجدت جلسة قائمة فهي صالحة
      const { data } = await sb.auth.getSession();
      session = data && data.session;
      if (!session) { fail(); return true; }
    }
    cleanUrl();
    if (session && session.user) {
      const changed = session.user.id !== (authUser && authUser.id);
      authUser = session.user;
      if (isRecovery) { ui.authRecovery = true; ui.authOpen = true; ui.authMsg = 'اكتب كلمة مرور جديدة لحسابك 🔑'; renderSheet(); render(); return true; }
      ui.authOpen = false; ui.authMsg = ''; renderSheet();
      if (changed) notice('أهلًا ' + authDisplayName() + ' · جارٍ مزامنة جولاتك وحزمك');
      render(); syncCloud(); // إنشاء/تحديث profiles ودمج السجل والحزم تلقائيًا
    }
    return true;
  } catch (e) { fail(e); return true; }
}
function initAuth() {
  if (authInitDone || !ensureSb()) return;
  authInitDone = true;
  const sub = sb.auth.onAuthStateChange((event, session) => {
    const user = session ? session.user : null;
    const changed = (user && user.id) !== (authUser && authUser.id);
    authUser = user;
    if (!user) { authProfile = null; cloudState = 'guest'; render(); return; }
    if (location.hash.includes('access_token'))
      history.replaceState(null, '', location.pathname + location.search); // تنظيف رابط الدخول السحري
    if (changed || event === 'SIGNED_IN') {
      ui.authOpen = false; renderSheet();
      notice('أهلًا ' + authDisplayName() + ' · جارٍ مزامنة جولاتك وحزمك');
      clearTimerRef('cloudKick');
      timers.cloudKick = setTimeout(() => { timers.cloudKick = null; syncCloud(); }, 0); // خارج رد النداء حتى لا يتعارض مع قفل الجلسة
    }
    render();
  });
  authSub = (sub && sub.data && sub.data.subscription) || null;
  handleAuthCallback().then(handled => {
    if (handled) { render(); return; }
    return sb.auth.getSession().then(({ data }) => {
      if (data && data.session && !authUser) { authUser = data.session.user; syncCloud(); }
      render();
    });
  }).catch(() => {});
  if (!onlineHandler) {
    onlineHandler = () => { if (authUser) syncCloud(); };
    window.addEventListener('online', onlineHandler);
  }
  clearTimerRef('cloud');
  timers.cloud = setInterval(() => { if (!authUser || document.visibilityState !== 'visible') return;
    if (cloudState !== 'ok') syncCloud(); else flushCloudPending(); }, 60000);
}
function authBarHtml() {
  if (!authUser)
    return `<div class="auth-bar"><button class="btn ghost sm auth-login-btn" onclick="MG.openAuth()">تسجيل الدخول لحفظ جولاتك</button></div>`;
  const av = authAvatar();
  return `<div class="auth-bar"><span class="auth-chip">
    ${av ? `<img class="auth-avatar" src="${esc(av)}" alt="" decoding="async" loading="lazy">` : `<span class="auth-emoji">${esc(me.emoji)}</span>`}
    <b>${esc(authDisplayName())}</b>
    <span class="muted small">${cloudStatusText()}</span>
    <button class="tool-btn" onclick="MG.syncNow()" title="مزامنة الآن" aria-label="مزامنة الآن">🔄</button>
    <button class="btn ghost sm auth-logout-btn" onclick="MG.signOut()">تسجيل الخروج</button>
  </span></div>`;
}
function authSheetHtml() {
  if (ui.authRecovery) return `<div class="sheet-back"><div class="sheet auth-sheet">${alertSlotHtml()}
    <div class="center"><div style="font-size:2.6rem">🔑</div><h2>كلمة مرور جديدة</h2>
    <p class="muted">اكتب كلمة مرور جديدة (٦ أحرف على الأقل) لحسابك.</p></div>
    <label class="lbl">كلمة المرور الجديدة</label>
    <input class="field" id="auth-password" type="password" dir="ltr" autocomplete="new-password"
      placeholder="••••••••" onkeydown="if(event.key==='Enter')MG.saveNewPass()">
    ${ui.authMsg ? `<p class="center auth-msg" role="status">${esc(ui.authMsg)}</p>` : ''}
    <button class="btn big" style="margin-top:14px" onclick="MG.saveNewPass()">حفظ كلمة المرور</button>
    </div></div>`;
  const signup = ui.authTab === 'signup';
  return `<div class="sheet-back" onclick="if(event.target===this)MG.closeAuth()">
   <div class="sheet auth-sheet">${alertSlotHtml()}
    <div class="center"><div style="font-size:2.6rem">☁️</div>
    <h2>تسجيل الدخول لحفظ جولاتك</h2>
    <p class="muted">اختياري تمامًا — اللعب كضيف متاح دائمًا. بحسابك تُحفظ جولاتك وحزم أسئلتك واسمك، فلا تتكرر الأسئلة عليك من أي جهاز.</p></div>
    <div class="auth-tabs" role="tablist">
      <button class="auth-tab ${signup ? '' : 'on'}" role="tab" aria-selected="${!signup}" onclick="MG.setAuthTab('login')">تسجيل الدخول</button>
      <button class="auth-tab ${signup ? 'on' : ''}" role="tab" aria-selected="${signup}" onclick="MG.setAuthTab('signup')">إنشاء حساب جديد</button>
    </div>
    ${signup ? `<label class="lbl">الاسم المستعار (اختياري)</label>
    <input class="field" id="auth-name" type="text" autocomplete="nickname" placeholder="مثال: أبو فهد"
      value="${esc(ui.authName)}" oninput="MG.authNameInput(this.value)">` : ''}
    <label class="lbl">بريدك الإلكتروني</label>
    <input class="field" id="auth-email" type="email" dir="ltr" autocomplete="email" placeholder="name@example.com"
      value="${esc(ui.authEmail)}" oninput="MG.authEmailInput(this.value)">
    <label class="lbl">كلمة المرور</label>
    <div class="auth-pass-wrap">
      <input class="field" id="auth-password" type="${ui.authShowPass ? 'text' : 'password'}" dir="ltr"
        autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="••••••••"
        value="${esc(ui.authPassword)}" oninput="MG.authPassInput(this.value)"
        onkeydown="if(event.key==='Enter')MG.submitAuth()">
      <button type="button" class="auth-eye" onclick="MG.toggleAuthPass()"
        aria-label="${ui.authShowPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}" title="${ui.authShowPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}">${ui.authShowPass ? '🙈' : '👁️'}</button>
    </div>
    <button class="btn big" style="margin-top:14px" ${ui.authBusy ? 'disabled' : ''} onclick="MG.submitAuth()">
      ${ui.authBusy ? 'جارٍ التحقق...' : signup ? 'إنشاء الحساب' : 'تسجيل الدخول'}</button>
    ${ui.authMsg ? `<p class="center auth-msg" role="status">${esc(ui.authMsg)}</p>` : ''}
    ${signup ? '' : `<div class="row" style="justify-content:center;margin-top:10px">
      <button class="tool-btn" onclick="MG.forgotPass()">نسيت كلمة المرور؟</button>
      <button class="tool-btn" onclick="MG.resendConfirm()">إعادة إرسال تأكيد البريد</button></div>`}
    <button class="btn ghost big" style="margin-top:14px" onclick="MG.closeAuth()">العب كضيف</button>
   </div></div>`;
}

// ---------- لقطة الجولة النشطة: العودة للوبي دون فقدان الجولة أو النقاط ----------
const clone = o => o == null ? null : JSON.parse(JSON.stringify(o));
function snapshotKey() { return 'mg-snapshot-' + (S ? S.code : ''); }
function clearSnapshot() {
  if (S) S.activeRoundSnapshot = null;
  try { localStorage.removeItem(snapshotKey()); } catch (e) {}
}
function saveActiveSnapshot() {
  if (!isHost || !S || !['game','board','board-setup'].includes(S.phase)) return null;
  const now = Date.now();
  const snap = { phase: S.phase, savedAt: now, game: clone(S.game), board: clone(S.board), buzzer: clone(S.buzzer),
    boardCfg: clone(ui.boardCfg), remainMs: null, boardRemainMs: null, boardWasPaused: false,
    title: S.phase === 'game' && S.game ? S.game.title
      : S.phase === 'board' ? 'لوحة الأسئلة' : 'إعداد سين جيم' };
  if (snap.game) {
    if (snap.game.endsAt) snap.remainMs = Math.max(0, snap.game.endsAt - now);
    snap.game.endsAt = null; // المؤقت يتجمد أثناء اللوبي ويُستأنف من المتبقي
  }
  if (snap.board && snap.board.open) {
    snap.boardWasPaused = !!snap.board.open.paused;
    snap.boardRemainMs = snap.board.open.paused
      ? Math.max(0, (snap.board.open.remain || 0) * 1000)
      : Math.max(0, (snap.board.open.endsAt || now) - now);
    snap.board.open.endsAt = null;
  }
  S.activeRoundSnapshot = snap;
  // نسخة احتياطية محلية عند المضيف تشمل أسرار الجولة (لا تُبث)
  try { localStorage.setItem(snapshotKey(), JSON.stringify({ code: S.code, snap, H })); } catch (e) {}
  return snap;
}
function goToLobby() {
  if (!isHost || !S) return;
  // هجر لعبة منتهية للوبي لا يبتلع مكسب بطولتها: سجّله قبل مغادرة الشاشة
  if (S.tournament && S.tournament.active && S.phase === 'game' && S.game && S.game.sub === 'reveal' && S.game.round >= S.game.rounds)
    recordTournamentGame(S.game.title);
  if (['game','board'].includes(S.phase)) finalizePlayedRound();
  // جولة منتهية (كشف) لا لقطة استئناف لها، وإلا حُجبت بطاقات البطولة بين الألعاب
  if (S.phase === 'game' && S.game && S.game.sub === 'reveal') clearSnapshot();
  else if (['game','board','board-setup'].includes(S.phase)) saveActiveSnapshot();
  if (S.phase === 'podium' || S.phase === 'board-podium') clearSnapshot();
  S.phase = 'lobby'; S.game = null; S.board = null;
  ui.navTab = ui._navIntent || 'lobby'; ui._navIntent = null; ui.moreOpen = false; ui.reactOpen = false;
  ui.briefFor = null; renderSheet();
  pushState();
}
function resumeRound() {
  if (!isHost || !S || !S.activeRoundSnapshot) return;
  const snap = S.activeRoundSnapshot;
  // استرجاع أسرار المضيف من النسخة المحلية إن فُقدت من الذاكرة
  if ((!H || (!H.secret && !H.boardCells)) ) {
    try {
      const bak = JSON.parse(localStorage.getItem(snapshotKey()) || 'null');
      if (bak && bak.code === S.code && bak.H) H = bak.H;
    } catch (e) {}
  }
  S.phase = snap.phase;
  S.game = clone(snap.game); S.board = clone(snap.board);
  if (snap.buzzer) S.buzzer = clone(snap.buzzer);
  if (snap.boardCfg) ui.boardCfg = clone(snap.boardCfg);
  if (S.game && snap.remainMs != null && S.game.sub !== 'reveal')
    S.game.endsAt = Date.now() + snap.remainMs;
  if (S.board && S.board.open) {
    if (snap.boardWasPaused) {
      S.board.open.paused = true;
      S.board.open.remain = Math.ceil((snap.boardRemainMs || 0) / 1000);
      S.board.open.endsAt = null;
    } else {
      S.board.open.paused = false;
      S.board.open.endsAt = Date.now() + (snap.boardRemainMs || 0);
    }
  }
  S.activeRoundSnapshot = null;
  try { localStorage.removeItem(snapshotKey()); } catch (e) {}
  pushState(); // الحالة أولًا حتى لا تُمسح الأسرار كجولة سابقة عند وصولها
  // إعادة إرسال البطاقات/الكلمات السرية لأصحابها
  if (H && H.secret && H.secret.priv)
    Object.entries(H.secret.priv).forEach(([pid, kinds]) =>
      Object.entries(kinds).forEach(([k, v]) => sendPriv(pid, k, v)));
  deliverRoundWord(); // كلمة الرسّام/الشارح بحزمة مربوطة برقم الجولة
  hostDrawSnapshot('*'); // استئناف: الرسمة تعود لكل الأجهزة بلقطة كاملة
  toast('استؤنفت الجولة من حيث وقفت ▶️');
}
function discardSnapshot() {
  if (!isHost || !S || !S.activeRoundSnapshot) return;
  if (!confirm('بدء جولة جديدة يمسح الجولة المحفوظة فقط، ونقاط اللاعبين تبقى كما هي. متأكد؟')) return;
  finalizePlayedRound(); if (H) H.currentRound = null;
  clearSnapshot(); S.game = null; S.board = null; S.phase = 'lobby';
  pushState(); toast('مُسحت الجولة المحفوظة — اختر لعبة جديدة 🎲');
}


// ---------- سجل النقاط (ledger): المضيف وحده يحسب ويرسل المجاميع ----------
// كل جولة/عملية لها معرف فريد، والمجموع الكلي يُشتق بجمع السجل من الصفر عند
// المضيف قبل كل بث — لا زيادة فوق القديم، فإعادة البث/التحديث/الانقطاع/الاستئناف
// لا تكرر النقاط أبدًا. الضيوف والتلفزيون يعرضون مجاميع المضيف كما وصلت فقط.
function cleanDelta(delta) {
  const out = {};
  Object.entries(delta || {}).forEach(([k, v]) => {
    const n = Number(v);
    if (Number.isFinite(n) && n !== 0) out[k] = Math.round(n * 10000) / 10000;
  });
  return out;
}
// قسم 0: سجل مستقل لكل لعبة حسب gameId، وقيوده حسب roundId عند المضيف وحده.
// المجموع الكلي والتفصيل يُشتقان من سجلات الألعاب باستبدال/تحديث قيد الجولة
// نفسه — لا += فوق القديم، فلا تكرار عند تحديث/انقطاع/إعادة بث/استئناف.
function gameLedgerTitle(gameId, entry) {
  if (gameId === 'opening') return 'رصيد سابق';
  const def = gameDef(gameId);
  return (entry && entry.title) || (def && def.title) || gameId;
}
function ensureGameLedgers() {
  if (!S) return {};
  if (!S.gameLedgers || typeof S.gameLedgers !== 'object' || Array.isArray(S.gameLedgers)) {
    // ترحيل غرفة جارية/مستعادة من السجل المسطح القديم دون فقدان أي نقطة:
    // القيود نفسها تُجمّع تحت لعبتها، وscoreLedger يبقى مرآة مسطحة للتوافق.
    S.gameLedgers = {};
    (Array.isArray(S.scoreLedger) ? S.scoreLedger : []).forEach(e => {
      const gid = e.gameId || 'opening';
      if (!S.gameLedgers[gid]) S.gameLedgers[gid] = { gameId: gid, title: gameLedgerTitle(gid, e), entries: [] };
      if (!S.gameLedgers[gid].entries.some(x => x.id === e.id)) S.gameLedgers[gid].entries.push(e);
    });
    if (!Object.keys(S.gameLedgers).length && !Array.isArray(S.scoreLedger) && S.players.some(pl => pl.score)) {
      // غرفة من نسخة قبل أي سجل: رصيد افتتاحي واحد. سجل فارغ موجود = إعادة ضبط
      // مقصودة، فلا يُبعث الرصيد من جديد.
      const delta = {}; S.players.forEach(pl => { if (pl.score) delta[pl.id] = pl.score; });
      S.gameLedgers.opening = { gameId: 'opening', title: 'رصيد سابق',
        entries: [{ id: 'opening:' + (S.sessionId || S.code || ''), kind: 'opening', gameId: 'opening', delta, at: Date.now() }] };
    }
  }
  Object.values(S.gameLedgers).forEach(gl => { if (!Array.isArray(gl.entries)) gl.entries = []; });
  syncFlatScoreLedger();
  return S.gameLedgers;
}
function syncFlatScoreLedger() {
  if (!S || !S.gameLedgers) return [];
  S.scoreLedger = Object.values(S.gameLedgers).flatMap(gl => gl.entries || []);
  return S.scoreLedger;
}
function ensureScoreLedger() {
  if (!S) return [];
  ensureGameLedgers();
  return S.scoreLedger;
}
// تفصيل نحيف يُبث للكل: مجاميع كل لعبة جاهزة من المضيف، بلا قيود ولا حساب محلي.
function computeScoreBreakdown() {
  const out = [];
  Object.values(ensureGameLedgers()).forEach(gl => {
    const scores = {}; let rounds = 0, lastAt = 0;
    (gl.entries || []).forEach(e => {
      if (e.kind === 'round') rounds++;
      lastAt = Math.max(lastAt, e.at || 0);
      Object.entries(e.delta || {}).forEach(([pid, pts]) => {
        scores[pid] = Math.round(((scores[pid] || 0) + (Number(pts) || 0)) * 10000) / 10000;
      });
    });
    if (rounds || Object.values(scores).some(v => v))
      out.push({ gameId: gl.gameId, title: gl.title || gameLedgerTitle(gl.gameId), rounds, scores, lastAt });
  });
  return out.sort((a, b) => a.lastAt - b.lastAt);
}
function ensureTournamentLedger() {
  const t = S && S.tournament; if (!t) return [];
  const hadLedger = Array.isArray(t.ledger);
  if (!hadLedger) t.ledger = [];
  if (!hadLedger && Object.values(t.scores || {}).some(v => v)) {
    t.ledger.push({ id: 't-opening:' + (t.startedAt || ''), kind: 'opening',
      delta: cleanDelta(t.scores), at: Date.now() });
  }
  return t.ledger;
}
function ensureBoardLedger(board) {
  const b = board || (S && S.board); if (!b) return [];
  if (!b.id) b.id = uid();
  const hadLedger = Array.isArray(b.ledger);
  if (!hadLedger) b.ledger = [];
  if (!hadLedger && (b.teams || []).some(t => t.score)) {
    const delta = {}; b.teams.forEach((t, i) => { if (t.score) delta[i] = t.score; });
    b.ledger.push({ id: 'b-opening:' + b.id, kind: 'opening', delta, at: Date.now() });
  }
  return b.ledger;
}
function rebuildScoresFromLedger() {
  if (!isHost || !S) return;
  const totals = {};
  Object.values(ensureGameLedgers()).forEach(gl => (gl.entries || []).forEach(e =>
    Object.entries(e.delta || {}).forEach(([pid, pts]) => {
      totals[pid] = (totals[pid] || 0) + (Number(pts) || 0);
    })));
  S.players.forEach(pl => { pl.score = Math.round((totals[pl.id] || 0) * 10000) / 10000; });
  S.scoreBreakdown = computeScoreBreakdown();
  const t = S.tournament;
  if (t) {
    const tt = {};
    ensureTournamentLedger().forEach(e => Object.entries(e.delta || {}).forEach(([pid, pts]) => {
      tt[pid] = (tt[pid] || 0) + (Number(pts) || 0);
    }));
    t.scores = t.scores || {};
    Object.keys(t.scores).forEach(pid => { t.scores[pid] = Math.round((tt[pid] || 0) * 10000) / 10000; });
    Object.entries(tt).forEach(([pid, v]) => { t.scores[pid] = Math.round(v * 10000) / 10000; });
  }
  const rebuildBoard = b => {
    if (!b || !Array.isArray(b.teams)) return;
    const bt = {};
    ensureBoardLedger(b).forEach(e => Object.entries(e.delta || {}).forEach(([i, pts]) => {
      bt[i] = (bt[i] || 0) + (Number(pts) || 0);
    }));
    b.teams.forEach((team, i) => { team.score = Math.round((bt[i] || 0) * 10000) / 10000; });
  };
  rebuildBoard(S.board);
  if (S.activeRoundSnapshot && S.activeRoundSnapshot.board) rebuildBoard(S.activeRoundSnapshot.board);
}
// إضافة/استبدال قيد بمعرف فريد: نفس المعرف لا يُحسب مرتين أبدًا،
// والاستبدال (تعديل مضيف) يعيد كتابة قيد الجولة نفسه ثم يُبنى المجموع من السجل.
function upsertLedgerEntry(ledger, entry, replace) {
  const i = ledger.findIndex(e => e.id === entry.id);
  if (i >= 0) {
    if (!replace) return { entry: ledger[i], applied: false };
    ledger[i] = { ...ledger[i], ...entry, revisedAt: Date.now() };
    return { entry: ledger[i], applied: true };
  }
  ledger.push(entry);
  return { entry, applied: true };
}

// ---------- بطولة المجلس والبطاقات التكتيكية ----------
function initTournamentPlayer(pid) {
  const t = S.tournament; if (!t) return;
  if (t.scores[pid] == null) t.scores[pid] = 0;
  if (!t.cards[pid]) t.cards[pid] = { double: true, steal: true, freeze: true };
}
function startTournament(total) {
  if (!isHost || !S) return;
  S.tournament = { active: true, total: total || 3, played: [], scores: {}, ledger: [], cards: {},
    armedDouble: {}, frozen: {}, log: [], startedAt: Date.now(), championId: null };
  S.players.forEach(p => initTournamentPlayer(p.id));
  pushState();
  toast(`🏆 بدأت بطولة المجلس: ${S.tournament.total} ألعاب بنقاط تراكمية وبطاقات تكتيكية`);
}
function endTournament() {
  if (!isHost || !S) return;
  S.tournament = null; pushState(); toast('انتهت البطولة');
}
function tournamentStandings() {
  const t = S.tournament; if (!t) return [];
  return S.players.map(p => ({ ...p, tScore: t.scores[p.id] || 0 }))
    .sort((a, b) => b.tScore - a.tScore);
}
function cardAction(from, data) {
  if (!isHost) return; // البطاقات ونقاطها عند المضيف وحده
  const t = S.tournament;
  if (!t || !t.active || !data) return;
  // البطاقات بين الألعاب فقط: لا تسري على لعبة جارية أو مستأنفة من لقطة
  if (S.phase === 'game' || S.phase === 'board' || S.activeRoundSnapshot) {
    sendPriv(from, 'card-msg', { msg: 'البطاقات تُستخدم بين الألعاب فقط 🃏' }); return;
  }
  initTournamentPlayer(from);
  const meP = playerById(from); if (!meP) return;
  const kind = data.kind, target = data.targetId;
  if (!t.cards[from][kind]) return;
  const tName = pid => { const p = playerById(pid); return p ? `${p.emoji} ${p.name}` : 'لاعب'; };
  if (kind === 'double') {
    if (t.armedDouble[from]) return;
    t.armedDouble[from] = true; t.cards[from].double = false;
    t.log.push(`🃏 ${tName(from)} فعّل بطاقة مضاعفة ×٢ للعبة الجاية`);
  } else if (kind === 'steal' || kind === 'freeze') {
    if (!target || target === from || !playerById(target)) return;
    initTournamentPlayer(target);
    if (kind === 'steal') {
      rebuildScoresFromLedger();
      const amt = Math.min(5, t.scores[target] || 0);
      if (amt <= 0) { sendPriv(from, 'card-msg', { msg: 'ما عنده نقاط بطولة تُسرق بعد' }); return; }
      const stealId = 'steal:' + from + ':' + ((data && data._mid) || uid());
      const res = upsertLedgerEntry(ensureTournamentLedger(),
        { id: stealId, kind: 'card-steal', delta: { [target]: -amt, [from]: amt }, at: Date.now() });
      if (!res.applied) return; // إعادة إرسال نفس السرقة لا تكررها
      rebuildScoresFromLedger();
      t.cards[from].steal = false;
      t.log.push(`🦹 ${tName(from)} سرق ${amt} نقاط بطولة من ${tName(target)}`);
      fx('steal');
    } else {
      if (t.frozen[target]) return;
      t.frozen[target] = true; t.cards[from].freeze = false;
      t.log.push(`🧊 ${tName(from)} جمّد ${tName(target)} — مكسبه في اللعبة الجاية صفر`);
      fx('ban');
    }
  } else return;
  pushState();
}
// تُستدعى عند تتويج لعبة لاعبين: مكسب البطولة من قيود سجل الجولات لهذه اللعبة
// وحدها، والتضاعف/التجميد يُطبقان مرة واحدة فقط بقيد بطولة بمعرف فريد —
// إعادة الاستدعاء/البث/الاستئناف ترجع النتيجة نفسها بلا تدبيل.
function recordTournamentGame(title) {
  if (!isHost) return null;
  const t = S.tournament;
  if (!t) return null;
  const gameKey = (H && H.tournGameKey) || '';
  if (!gameKey) { rebuildScoresFromLedger(); return t.played.length >= t.total ? 'done' : 'between'; }
  const entryId = 't-game:' + (t.startedAt || '') + ':' + gameKey;
  const ledger = ensureTournamentLedger();
  const existing = ledger.find(e => e.id === entryId);
  if (existing) {
    rebuildScoresFromLedger();
    return t.played.length >= t.total ? 'done' : 'between';
  }
  if (!t.active) return null;
  const seen = new Set((H && H.tournSeenEntryIds) || []);
  const gains = {};
  ensureScoreLedger().forEach(e => {
    if (seen.has(e.id)) return;
    Object.entries(e.delta || {}).forEach(([pid, pts]) => { gains[pid] = (gains[pid] || 0) + (Number(pts) || 0); });
  });
  S.players.forEach(p => {
    initTournamentPlayer(p.id);
    let gain = gains[p.id] || 0;
    if (t.frozen[p.id]) { if (gain > 0) t.log.push(`🧊 تجميد ${p.emoji} ${p.name}: راح مكسبه (${fmtPts(gain)})`); gain = 0; delete t.frozen[p.id]; }
    if (t.armedDouble[p.id] && gain > 0) { gain *= 2; t.log.push(`🃏 مضاعفة ${p.emoji} ${p.name}: صار مكسبه ${fmtPts(gain)}`); delete t.armedDouble[p.id]; }
    gains[p.id] = Math.round(gain * 10000) / 10000;
  });
  upsertLedgerEntry(ledger, { id: entryId, kind: 'tournament-game', title, delta: cleanDelta(gains), at: Date.now() });
  rebuildScoresFromLedger();
  const winner = [...S.players].sort((a, b) => (gains[b.id] || 0) - (gains[a.id] || 0))[0];
  if (!t.played.some(g => g.entryId === entryId))
    t.played.push({ entryId, title, winnerName: winner ? winner.name : '', at: Date.now(), gains });
  if (H) { H.tournSeenEntryIds = null; H.tournGameKey = null; }
  if (t.played.length >= t.total) {
    const champ = tournamentStandings()[0];
    t.championId = champ ? champ.id : null; t.active = false;
    return 'done';
  }
  return 'between';
}
function tournamentHtml(compact) {
  const t = S.tournament;
  if (!t) {
    if (!isHost || S.phase !== 'lobby') return '';
    return `<div class="card tourney-card">
      <h3>بطولة المجلس</h3>
      <p class="muted small">سلسلة ألعاب بنقاط تراكمية، ولكل لاعب ٣ بطاقات تكتيكية مرة واحدة بالبطولة: مضاعفة ×٢، سرقة ٥، تجميد خصم. لوحة الأسئلة لا تضيف نقاط بطولة.</p>
      <div class="row"><span class="muted">عدد الألعاب:</span>
        <span class="seg">${[3,5].map(n => `<button class="${ui.tourneyGames === n ? 'sel' : ''}" onclick="MG.setTourneyGames(${n})"><span class="num">${n}</span></button>`).join('')}</span>
        <button class="btn amber" onclick="MG.startTournament()">ابدأ البطولة</button></div>
    </div>`;
  }
  const rows = tournamentStandings();
  const myCards = (t.cards[me.id] || {});
  const others = S.players.filter(p => p.id !== me.id);
  const target = others.some(p => p.id === ui.cardTarget) ? ui.cardTarget : (others[0] || {}).id;
  return `<div class="card tourney-card">
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">بطولة المجلس — لعبة <span class="num">${Math.min(t.played.length + 1, t.total)}</span> من <span class="num">${t.total}</span></h3>
      ${isHost ? '<button class="tool-btn" onclick="MG.endTournament()">إنهاء البطولة</button>' : ''}
    </div>
    <div class="lb" style="margin-top:10px">${rows.map((p, i) => `<div class="lb-row ${i === 0 ? 'first' : ''}">
      <span class="rank num">${i + 1}</span>${playerAvatarHtml(p,'lb-avatar')}
      <span class="nm">${esc(p.name)}${p.id === me.id ? ' (أنت)' : ''}${t.armedDouble[p.id] ? ' <span class="badge amber">×٢ مفعّلة</span>' : ''}${t.frozen[p.id] ? ' <span class="badge blue">🧊 مجمّد</span>' : ''}</span>
      <b class="num">${fmtPts(p.tScore)}</b></div>`).join('')}</div>
    ${t.played.length ? `<p class="muted small">انلعبت: ${t.played.map(g => esc(g.title)).join(' ← ')}</p>` : ''}
    ${!compact && t.active && !ui.tv && !isSpectator() ? `<h3>بطاقاتك التكتيكية (مرة واحدة بالبطولة)</h3>
    <div class="row">
      <button class="btn sm amber" ${myCards.double ? '' : 'disabled'} onclick="MG.useCard('double',null,this)">🃏 مضاعفة ×٢ ${myCards.double ? '' : '(مستخدمة)'}</button>
      ${others.length ? `<select class="field" style="width:auto;flex:1;min-width:140px" onchange="MG.setCardTarget(this.value)">
        ${others.map(p => `<option value="${p.id}" ${p.id === target ? 'selected' : ''}>${p.emoji} ${esc(p.name)}</option>`).join('')}</select>
      <button class="btn sm violet" ${myCards.steal ? '' : 'disabled'} onclick="MG.useCard('steal','${target || ''}',this)">🦹 سرقة ٥ ${myCards.steal ? '' : '(مستخدمة)'}</button>
      <button class="btn sm blue" ${myCards.freeze ? '' : 'disabled'} onclick="MG.useCard('freeze','${target || ''}',this)">🧊 تجميد ${myCards.freeze ? '' : '(مستخدمة)'}</button>` : ''}
    </div>
    <p class="muted small">المضاعفة والتجميد يسريان على مكسب اللعبة الجاية، والسرقة فورية من نقاط البطولة.</p>` : ''}
    ${(t.log || []).length ? `<div class="example">${t.log.slice(-4).map(esc).join('<br>')}</div>` : ''}
  </div>`;
}
function tournamentPodiumHtml() {
  const t = S.tournament;
  if (!t) return podiumHtml(false);
  const rows = tournamentStandings();
  const champ = rows[0];
  const lines = rows.map((p, i) => `${['🥇','🥈','🥉'][i] || '▫️'} ${p.emoji} ${p.name}: ${fmtPts(p.tScore)} نقطة بطولة`);
  lines.push(`🏆 الألعاب: ${t.played.map(g => g.title).join('، ')}`);
  ui._summary = { title: 'بطولة المجلس', lines };
  return `<h1 class="center">بطل المجلس</h1>
    ${champ ? `<div class="podium"><div class="pod p1"><div class="medal">👑</div><div class="em">${playerAvatarHtml(champ,'podium-avatar')}</div>
      <div><b>${esc(champ.name)}</b></div><div class="num" style="font-size:1.6rem;font-weight:800">${fmtPts(champ.tScore)}</div>
      <div class="small" style="color:var(--amber);font-weight:700">بطل بطولة المجلس</div></div></div>` : ''}
    ${tournamentHtml(true)}
    <div class="grid2" style="margin-top:18px">
      ${isSpectator() ? '<div class="card center" style="margin:0">📺 شاشة عرض فقط — الملخص عند المضيف واللاعبين</div>' : `<button class="btn amber big" onclick="MG.copySummaryStored()" data-summary-title="بطولة المجلس">نسخ ملخص الواتساب</button>`}
      ${isHost ? '<button class="btn big" onclick="MG.finishTournament()">رجوع للألعاب</button>'
        : '<div class="card center" style="margin:0">المضيف يرجع بكم للألعاب — خلكم في الغرفة 🎉</div>'}
    </div>`;
}

// ---------- محرك الألعاب ----------
function resetBuzzer(disable) { ensureStats(); if (disable) S.buzzer.enabled = false;
  S.buzzer.roundId = (S.buzzer.roundId || 0) + 1; S.buzzer.openedAt = Date.now();
  S.buzzer.open = S.buzzer.enabled; S.buzzer.winnerId = null; S.buzzer.winnerName = ''; S.buzzer.winnerEmoji = ''; S.buzzer.winnerAt = null; }
function toggleBuzzer() {
  if (!isHost || !S) return; ensureStats();
  S.buzzer.enabled = !S.buzzer.enabled;
  if (S.buzzer.enabled && !S.buzzer.winnerId) resetBuzzer(); // الإيقاف/التشغيل لا يمحو فائزًا
  if (!S.buzzer.enabled) S.buzzer.open = false;
  pushState();
  toast(S.buzzer.enabled ? '🔔 جرس الأسرع مفعّل — أول من يضغط «أنا!» يفوز' : '🔕 أُوقف جرس الأسرع');
}
function reopenBuzzer() { if (!isHost || !S) return; ensureStats(); S.buzzer.enabled = true; resetBuzzer(); pushState(); }
const FAST_MECHS = ['five','emoji','photo','photoguess','closest','auction','draw','forbidden','majority'];
function buzzerWrapHtml() { return `<div data-buzzer>${buzzerHtml()}</div>`; }
function buzzerHtml() {
  if (!S || !S.buzzer || !S.buzzer.enabled) return '';
  const bz = S.buzzer;
  if (bz.winnerId) return `<div class="buzzer-win">${bz.winnerEmoji} <b>${esc(bz.winnerName)}</b> ضغط أولًا! 🔔
    ${isHost && !ui.tv ? '<button class="btn sm amber" onclick="MG.reopenBuzzer()">🔁 إعادة فتح الجرس</button>' : ''}</div>`;
  if (ui.tv || isSpectator()) return `<div class="buzzer-win">🔔 جرس الأسرع مفتوح — مين يضغط «أنا!» من جواله أولًا؟</div>`;
  return `<button class="btn buzzer-btn" onclick="MG.buzz(this)">🔔 أنا!</button>
    <p class="muted center small">جرس الأسرع: أول ضغطة تقفل الباقين</p>`;
}
function buzzerToggleHtml() {
  if (!isHost || ui.tv) return '';
  const on = S.buzzer && S.buzzer.enabled;
  return `<button class="tool-btn ${on ? 'armed' : ''}" onclick="MG.toggleBuzzer()">🔔 جرس الأسرع: ${on ? 'مفعّل' : 'موقف'}</button>`;
}
const _gameMap = new Map(D.GAMES.map(g => [g.id, g]));
function gameDef(id) { return _gameMap.get(id) || (S && S.generated.find(g => g.id === id)); }
// v56: أيقونات مصوّرة لكل الألعاب الـ17 (صور عبدالله) بدل الإيموجي في الكروت؛
// اللعبة المُولّدة ترث صورة لعبتها الأساس (mech)، وفشل التحميل يرجع للإيموجي.
const GAME_ICON_IDS = new Set(['majority','out','photo','draw','who','truthlie','five','closest','forbidden','auction','emoji','letters','lettertrap','spotlie','hotpotato','hivemind','board']);
function gameIconHtml(g, cls) {
  if (!g) return '🎲';
  const id = g.mech || g.id;
  if (!GAME_ICON_IDS.has(id)) return g.icon || '🎲';
  return `<img class="${cls || 'game-ic-img'}" src="games/${id}.webp?v=83" alt="" width="256" height="256" decoding="async" loading="lazy" onerror="this.outerHTML='${g.icon || '🎲'}'">`;
}
function mechOf(g) { return g.mech || g.id; }
function pickPrompt(gameId, bank) {
  H.used[gameId] = H.used[gameId] || [];
  if (!bank.length) return bank[0];
  const def = gameDef(gameId);
  const prefix = def && def.generated ? 'gen-' + mechOf(def) : gameId;
  const qidOf = i => gameQid(prefix, bank[i], i);
  let candidates = bank.map((_, i) => i).filter(i => !H.used[gameId].includes(i));
  if (!candidates.length) { H.used[gameId] = []; candidates = bank.map((_, i) => i); }
  const excluded = new Set(excludedQuestionIds());
  const avail = candidates.filter(i => !excluded.has(qidOf(i)));
  let idx;
  if (avail.length) {
    idx = avail[Math.floor(Math.random() * avail.length)];
  } else {
    // نفدت الأسئلة الجديدة: أعد تدوير الأقدم ظهورًا أولًا
    const seen = lastSeenMap();
    idx = [...candidates].sort((a, b) => (seen[qidOf(a)] || 0) - (seen[qidOf(b)] || 0))[0];
    toast(`تم تجديد أسئلة ${def ? def.title : 'اللعبة'} بعد استنفاد الجولات السابقة`);
  }
  H.used[gameId].push(idx);
  registerQuestion(qidOf(idx));
  return bank[idx];
}
function startGame(gameId) {
  const g = gameDef(gameId); if (!g) return;
  if (gameId === 'board') {
    saveLastGame('board');
    if (S.tournament && S.tournament.active) toast('🏆 ملاحظة: لوحة الأسئلة لا تضيف نقاط بطولة');
    return openBoardSetup();
  }
  const need = g.min || 1;
  if (activePlayers().length < need) return toast(`هذه اللعبة تحتاج ${need} لاعبين على الأقل`);
  if (S.activeRoundSnapshot && !confirm('فيه جولة محفوظة قابلة للاستئناف — بدء لعبة جديدة يمسحها. متأكد؟')) return;
  if (gameId === 'letters' && lettersCfg().cats.length < 2)
    return toast('اختر فئتين على الأقل في إعدادات «اسم حيوان جماد»');
  S.lastGameId = gameId; saveLastGame(gameId);
  S.gameStartScores = {}; S.players.forEach(p => S.gameStartScores[p.id] = p.score || 0);
  clearSnapshot();
  finalizePlayedRound();
  beginPlayedRound(g.title, gameId === 'letters' ? [...lettersCfg().cats]
    : gameId === 'hivemind' ? [hiveCat(hiveMindCfg().cat).title]
    : gameId === 'photoguess' ? [photoCat(photoGuessCfg().cat).title] : [g.cat], [gameId]);
  syncExcluded();
  statGame(gameId, g.title);
  if (S.tournament && S.tournament.active) {
    S.players.forEach(p => initTournamentPlayer(p.id));
    // مكسب البطولة يُشتق من قيود سجل هذه اللعبة وحدها (ما لم يكن موجودًا عند بدئها)
    H.tournGameKey = uid();
    H.tournSeenEntryIds = ensureScoreLedger().map(e => e.id);
  }
  resetBuzzer(true);
  H.trapUsedLetters = [];
  S.phase = 'game';
  S.game = { id: gameId, mech: mechOf(g), title: g.title, round: 1, rounds: S.rounds };
  setupRound();
  sndStart();
}
function setupRound() {
  const g = gameDef(S.game.id), mech = S.game.mech;
  const bank = g.prompts || D.BANKS[mech] || [];
  H.answers = {}; H.votes = {}; H.secret = {}; H.answerAt = {}; H.roundStart = Date.now(); clearPrivAll(); resetBuzzer();
  const round = S.game.round, final = round === S.game.rounds;
  const base = { id: S.game.id, mech, title: g.title, round, rounds: S.game.rounds, final, instanceId: uid(), participants: activePlayers().map(p=>p.id), scored:false,
    sub: 'play', submitted: [], reveal: null, dur: g.time || 30 };
  const players = activePlayers();
  if (mech === 'auction') {
    const item = pickPrompt(S.game.id, bank);
    if (Array.isArray(item)) { base.prompt = item[0]; base.auctionMax = item[1] || 100; }
    else { base.prompt = item; base.auctionMax = 100; }
  } else if (mech === 'majority' || mech === 'who' || mech === 'five') {
    base.prompt = pickPrompt(S.game.id, bank);
  } else if (mech === 'closest') {
    const [q, a] = pickPrompt(S.game.id, bank); base.prompt = q; H.secret.answer = a;
  } else if (mech === 'emoji') {
    const [e, a, alts] = pickPrompt(S.game.id, bank); base.prompt = e; H.secret.answer = a; H.secret.alts = alts || [a];
  } else if (mech === 'truthlie') {
    const item = pickPrompt(S.game.id, bank);
    const stmts = item.slice(0, 3).map((t, i) => ({ t, lie: i === item[3] }));
    const sh = shuffle(stmts); base.options = sh.map(s => s.t); H.secret.lieIndex = sh.findIndex(s => s.lie);
  } else if (mech === 'out') {
    const [cat, word] = pickPrompt(S.game.id, bank);
    const outP = players[Math.floor(Math.random() * players.length)];
    base.prompt = 'ناقشوا واسألوا بعضكم عن الكلمة السرية'; base.category = cat; base.sub = 'secret'; base.dur = 60;
    base.roundId = base.instanceId; base.cardAcks = [];
    H.secret = { word, cat, outId: outP.id };
    // تُحفظ البطاقات عند المضيف فقط هنا، وتُرسل بعد بث الحالة (انظر أسفل setupRound):
    // إرسالها قبل الحالة كان يجعل وصول الحالة يمسحها عند الضيوف فلا تصلهم الكلمة
    H.secret.priv = H.secret.priv || {};
    players.forEach(p => { H.secret.priv[p.id] = { card: p.id === outP.id
      ? { out: true, cat, roundId: base.instanceId } : { out: false, word, cat, roundId: base.instanceId } }; });
  } else if (mech === 'photo') {
    base.prompt = pickPrompt(S.game.id, bank); base.dur = 40;
  } else if (mech === 'letters') {
    const cfg = lettersCfg();
    let pool = LETTER_POOL.filter(l => !S.lettersUsed.includes(l) && !(cfg.excludeHard && LETTER_HARD.includes(l)));
    if (!pool.length) { S.lettersUsed = []; pool = LETTER_POOL.filter(l => !(cfg.excludeHard && LETTER_HARD.includes(l))); }
    const letter = pool[Math.floor(Math.random() * pool.length)];
    S.lettersUsed.push(letter);
    base.sub = 'draw'; base.letter = letter; base.cats = [...cfg.cats];
    base.cfg = { dur: cfg.dur, stop: !!cfg.stop, excludeHard: !!cfg.excludeHard };
    base.prompt = 'حرف ' + letter; base.dur = cfg.stop ? 0 : cfg.dur;
    base.startedAt = null; base.stopBy = null; base.collectReason = null; base.judge = null; base.helpUsed = {};
    base.roundId = uid(); base.stopRound = null;
    registerQuestion(hashId('letters|' + letter));
    if (H.currentRound && !H.currentRound.categories.includes('حرف ' + letter)) {
      H.currentRound.categories.push('حرف ' + letter); upsertPlayedRound();
    }
    try { // سجل الحروف المستخدمة محليًا (والجولة نفسها تُزامن سحابيًا بسجل الجولات)
      const used = cachedParse('mg-letters-used', []);
      const list = Array.isArray(used) ? used : [];
      list.unshift({ letter, at: Date.now(), code: S.code });
      localStorage.setItem('mg-letters-used', JSON.stringify(list.slice(0, 100)));
    } catch (e) {}
  } else if (mech === 'lettertrap') {
    const cfg = letterTrapCfg();
    base.prompt = pickPrompt(S.game.id, bank);
    base.roundId = base.instanceId;
    base.cfg = { mode: cfg.mode, letter: cfg.letter, dur: cfg.dur };
    base.dur = cfg.dur;
    if (cfg.mode === 'manual') base.bannedLetter = cfg.letter;
    else {
      H.trapUsedLetters = Array.isArray(H.trapUsedLetters) ? H.trapUsedLetters : [];
      let pool = LETTER_POOL.filter(l => !TRAP_RARE.includes(l) && !H.trapUsedLetters.includes(l));
      if (!pool.length) { H.trapUsedLetters = []; pool = LETTER_POOL.filter(l => !TRAP_RARE.includes(l)); }
      base.bannedLetter = pool[Math.floor(Math.random() * pool.length)];
      H.trapUsedLetters.push(base.bannedLetter);
    }
  } else if (mech === 'spotlie') {
    const cfg = spotLieCfg(), domain = spotDomain(cfg.domain);
    base.sub = 'write'; base.roundId = base.instanceId;
    base.cfg = { domain: domain.id, writeDur: cfg.writeDur, voteDur: cfg.voteDur };
    base.domain = domain.id; base.domainTitle = domain.title; base.prompt = domain.hint;
    base.dur = cfg.writeDur;
    base.spot = { queue: [], completed: [], skipped: [], ownerId: null, turnId: '', options: null,
      turnReveal: null, totalDelta: {}, stats: {} };
    H.secret = { spotEntries: {}, spotDrafts: {} };
  } else if (mech === 'hotpotato') {
    const cfg = hotPotatoCfg();
    base.prompt = pickPrompt(S.game.id, bank);
    base.roundId = base.instanceId;
    base.cfg = { dur: cfg.dur, penalty: cfg.penalty, points: cfg.points };
    base.dur = cfg.dur;
    const rot = players.length ? (round - 1) % players.length : 0;
    const order = players.map(p => p.id).slice(rot).concat(players.map(p => p.id).slice(0, rot)); // بداية الدور تدور كل جولة
    base.hot = { order, alive: [...order], dead: [], skipped: [], currentId: order[0] || null,
      turnId: base.instanceId + ':t1', turnNo: 1, answers: [], exploded: null, decisions: {},
      delta: {}, survivorId: null, finishedReason: null, lastBoomTurnId: '' };
  } else if (mech === 'hivemind') {
    const cfg = hiveMindCfg(), cat = hiveCat(cfg.cat);
    // بنك كل فئة مستقل في منع التكرار وسجل الجولات (مفتاح/معرف خاص بالفئة)
    base.prompt = pickPrompt('hivemind:' + cat.id, cat.prompts);
    base.roundId = base.instanceId;
    base.cfg = { cat: cat.id, dur: cfg.dur };
    base.cat = cat.id; base.catTitle = cat.title;
    base.dur = cfg.dur;
    base.hive = null; // المجموعات تُبنى عند الكشف فقط؛ الإجابات عند المضيف سرًا
  } else if (mech === 'photoguess') {
    const cfg = photoGuessCfg();
    let pool = photoPool(cfg.cat);
    if (!pool.length) pool = photoPool('random');
    const item = pickPrompt('photoguess:' + cfg.cat, pool);
    base.prompt = 'وش في الصورة؟ 🖼️'; base.guesses = []; base.roundId = base.instanceId;
    base.cfg = { cat: cfg.cat, dur: cfg.dur }; base.dur = cfg.dur;
    base.photo = item ? { img: item.img, cat: item.cat, catTitle: photoCat(item.cat).title,
      catIcon: photoCat(item.cat).icon } : null;
    H.secret = item ? { answer: item.name, alts: [item.name, ...(item.aliases || [])] } : {};
  } else if (mech === 'draw' || mech === 'forbidden') {
    const actor = players[(round - 1) % players.length];
    base.actorId = actor.id; base.guesses = []; base.img = null; base.clues = [];
    base.roundId = base.instanceId; // الكلمة مربوطة برقم هذه الجولة وصاحب دورها
    if (mech === 'draw') { const w = pickPrompt(S.game.id, bank); H.secret.word = w; base.prompt = 'خمّنوا الرسمة!'; base.wordLen = [...String(w).replace(/\s/g, '')].length;
      base.drawKey = uid(); base.drawSeq = 0;
      H.drawSync = { key: base.drawKey, strokes: [], seq: 0, seen: {}, img: '' }; }
    else { const [w, forb] = pickPrompt(S.game.id, bank); H.secret = { word: w, forb }; base.prompt = 'خمّنوا الكلمة من تلميحات الشارح'; }
  }
  base.endsAt = mech === 'letters' ? Date.now() + 2000 : Date.now() + base.dur * 1000; // v77: شاشة «تجهّز!» بالحرف لحظات ثم تبدأ للكل معًا
  S.game = base;
  pushState(); // الحالة أولًا ثم السرّ: لا يسبقها فيُمسح كبقايا جولة سابقة
  if (mech === 'draw' || mech === 'forbidden') deliverRoundWord();
  if (mech === 'out' && H.secret.priv)
    Object.entries(H.secret.priv).forEach(([pid, kinds]) =>
      Object.entries(kinds).forEach(([k, v]) => sendPriv(pid, k, v)));
}
function eligibleIds() {
  const g = S.game;
  // المشاركون مجمّدون عند بدء الجولة: المنضم المتأخر متفرج حتى الجولة التالية،
  // والمنقطع لا يجمّد الانتظار (يُحسب فقط إن أجاب قبل انقطاعه)
  let ids = (g.participants && g.participants.length ? g.participants : activePlayers().map(p => p.id))
    .filter(id => { const p = playerById(id); return p && (p.online !== false || g.submitted.includes(id)); });
  if ((g.mech === 'draw' || g.mech === 'forbidden') && g.sub === 'play') ids = ids.filter(id => id !== g.actorId);
  if (g.mech === 'spotlie' && g.sub === 'vote') ids = ids.filter(id => id !== (g.spot && g.spot.ownerId));
  if (g.mech === 'photo' && g.sub === 'vote' && (g.photos || []).length < 2) ids = [];
  return ids;
}
function maybeCompleteRound() {
  if (!isHost || !S || S.phase !== 'game' || !S.game) return false;
  const g = S.game;
  if (!allSubmitted()) return false;
  if (g.sub === 'play') {
    if (g.mech === 'hotpotato') return false; // الدور يمرر بالإجابة/الانفجار، لا باكتمال إجابات
    if (g.mech === 'hivemind') { revealHiveMind(); return true; }
    if (g.mech === 'photo') { g.endsAt = Date.now() - 1; return true; }
    if (g.mech === 'letters') { judgeLetters(); return true; }
    revealRound(); return true;
  }
  if (g.mech === 'spotlie' && g.sub === 'write') { beginSpotTurns(); return true; }
  if (g.sub === 'vote') {
    if (g.mech === 'out') outVoteReveal();
    else if (g.mech === 'spotlie') revealSpotTurn();
    else revealRound();
    return true;
  }
  if (g.sub === 'collect' && g.mech === 'letters') { judgeLetters(); return true; }
  return false;
}
function allSubmitted() { const ids = eligibleIds(); return ids.length > 0 && ids.every(id => S.game.submitted.includes(id)); }
function gameAction(type, from, data) {
  const g = S.game; if (!g) return;
  data = data || {};
  // فعل من جولة/نسخة سابقة (retry متأخر) لا يُحسب في الجولة الحالية أبدًا
  if (data._inst && g.instanceId && data._inst !== g.instanceId) return;
  const isParticipant = !g.participants || g.participants.includes(from);
  if (g.mech === 'letters' && type === 'letters-submit') return lettersSubmitAction(from, data || {});
  if (g.mech === 'letters' && type === 'letters-toggle') return lettersToggleAction(from, data || {});
  if (g.mech === 'letters' && type === 'letters-vote') return lettersVoteAction(from, data || {});
  if (g.mech === 'letters' && type === 'letters-help') return lettersHelpAction(from, data || {});
  if (g.mech === 'lettertrap' && type === 'answer' && data.draft) {
    if (!isParticipant || g.sub !== 'play') return;
    if (g.endsAt && Date.now() > g.endsAt + 1500) return;
    const draftText = String(data.value || '').trim().slice(0, 220);
    if (draftText || !g.submitted.includes(from)) H.answers[from] = draftText;
    return; // مسودة صامتة عند المضيف؛ فراغ ما بعد الإرسال لا يمسح الجملة النهائية
  }
  if (g.mech === 'hotpotato' && type === 'hot-answer') return hotAnswerAction(from, data);
  if (g.mech === 'hivemind' && type === 'answer') return hiveAnswerAction(from, data);
  if (g.mech === 'spotlie' && type === 'spot-submit') return spotSubmitAction(from, data);
  if (g.mech === 'spotlie' && type === 'spot-vote') return spotVoteAction(from, data);
  if (type === 'answer' && g.sub === 'play') {
    if (!isParticipant) return;
    if (g.endsAt && Date.now() > g.endsAt + 1500) return; // بعد الوقت بمهلة شبكة قصيرة
    if (['who','truthlie','out'].includes(g.mech)) return; // ألعاب تصويت لا إجابة نصية
    if (g.mech === 'draw' || g.mech === 'forbidden' || g.mech === 'photoguess') return guessAction(from, data.text);
    if (g.mech === 'photo') { if (!/^data:image\/(jpeg|png|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(data.value || '')) || String(data.value).length > 400000) return; }
    else if (data.value == null || String(data.value).trim() === '') return; // إجابة فارغة لا تُحسب
    if (g.mech === 'auction' || g.mech === 'closest') {
      const num = Number(String(data.value).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
      const bad = !Number.isInteger(num) || (g.mech === 'auction' && (num < 1 || num > (g.auctionMax || 100))) || Math.abs(num) > 1000000;
      if (bad) {
        const msg = g.mech === 'auction' ? `العرض لازم رقم صحيح من ١ إلى ${g.auctionMax || 100} 💰` : 'اكتب رقمًا صحيحًا كاملًا 🎯';
        rejectAnswer(from, msg, 'ans-in');
        return;
      }
      data = { ...data, value: num };
    }
    H.answers[from] = g.mech === 'lettertrap' ? String(data.value).trim().slice(0, 220) : data.value;
    H.answerAt = H.answerAt || {}; H.answerAt[from] = Date.now();
    if (!g.submitted.includes(from)) g.submitted.push(from);
    if (allSubmitted()) {
      if (g.mech === 'photo') { g.endsAt = Date.now() - 1; return; }
      return revealRound();
    }
    return pushState();
  }
  if (type === 'vote') {
    // تصويت مقيد باللعبة والطور والأهلية والهدف، مرة واحدة لا تتغير
    const voteMechs = { who: 'play', truthlie: 'play', out: 'vote', photo: 'vote' };
    if (voteMechs[g.mech] !== g.sub || !isParticipant || H.votes[from] != null) return;
    if (g.endsAt && Date.now() > g.endsAt + 1500) return;
    if ((g.mech === 'who' || g.mech === 'out') && (data.value === from || !playerById(data.value) || (g.participants && !g.participants.includes(data.value)))) return;
    if (g.mech === 'truthlie' && !(Number.isInteger(data.value) && data.value >= 0 && data.value < (g.options || []).length)) return;
    if (g.mech === 'photo' && (data.value === from || !(g.photos || []).some(ph => ph.pid === data.value))) return;
    H.votes[from] = data.value; H.answerAt = H.answerAt || {}; H.answerAt[from] = Date.now();
    if (!g.submitted.includes(from)) g.submitted.push(from);
    if (allSubmitted()) {
      if (g.mech === 'photo') return revealRound();
      if (g.mech === 'out') return outVoteReveal();
      return revealRound();
    }
    return pushState();
  }
  if (type === 'draw-resync') {
    if (from !== g.actorId || !data || (g.drawKey && data.key !== g.drawKey)) return;
    const store = hostDrawStore();
    (data.strokes || []).forEach(cs => {
      if (!store.strokes.some(x => x.i === cs.i)) store.strokes.push(cs);
    });
    store.seq++; g.drawSeq = store.seq; hostDrawSnapshot('*'); saveHostBackup(); return;
  }
  if (type === 'draw-batch') return hostApplyDrawBatch(from, data);
  if (type === 'draw-op') return hostApplyDrawOp(from, data);
  if (type === 'draw-img' && from === g.actorId) {
    // لقطة صورة احتياطية فقط: لا بث حالة كاملة عند كل ضربة
    g.img = data.img; const store = hostDrawStore(); if (store) store.img = data.img;
    if (g.actorId !== me.id) applyDrawEvent({ kind: 'img', key: g.drawKey, img: data.img });
    broadcastDraw({ kind: 'img', key: g.drawKey, img: data.img });
    saveHostBackup(); return;
  }
  if (type === 'clue' && from === g.actorId) {
    const t = String(data.text || '').trim().slice(0, 120); if (!t) return;
    if ((g.clues || []).length >= 20) { rejectAnswer(from, 'وصلت حد التلميحات — خَلّ المجلس يخمّن 💬', 'clue-in'); return; }
    const toks = norm(t).split(' ').map(w => w.replace(/^ال/,''));
    const stemHit = (tok, f) => { const ff = norm(f).replace(/^ال/,'');
      return tok === ff || (ff.length >= 3 && tok.startsWith(ff)) || (tok.length >= 3 && ff.startsWith(tok) && tok.length >= ff.length - 1); };
    const bad = [H.secret.word, ...(H.secret.forb || [])].filter(Boolean)
      .find(f => toks.some(tok => stemHit(tok, f)) || norm(t).replace(/ /g,'') === norm(f).replace(/^ال/,''));
    if (bad) { const msg = `فيه كلمة ممنوعة: ${bad}`;
      if (from === me.id) { priv['clue-error'] = { msg }; applyAnswerReject('clue-in', ''); render(); }
      else sendPriv(from, 'clue-error', { msg });
      return; }
    g.clues.push(t); return pushState();
  }
  if (type === 'rescue' && g.sub === 'rescue' && from === H.secret.outId) {
    H.secret.rescuePick = data.value; return outFinal();
  }
}
function guessAction(from, text) {
  if (!isHost) return; // أول صح يُحسم بوقت وصوله للمضيف وحده
  const g = S.game, t = String(text || '').trim();
  if (!t || from === g.actorId || g.sub !== 'play' || g.scored || g.winnerId) return; // بعد القفل لا نقاط
  if (g.participants && !g.participants.includes(from)) return;
  if (g.endsAt && Date.now() > g.endsAt + 1500) return;
  const p = playerById(from);
  const SYN = { 'هاتف': ['جوال','تلفون'], 'طائرة': ['طيارة'], 'سيارة': ['عربية'], 'قهوة': ['قهوه'], 'شاطئ': ['بحر'], 'أسد': ['ليث'], 'جمل': ['بعير'] };
  const gk = x => normLetters(x).replace(/^ال/, '').replace(/ /g, '');
  const isPhoto = g.mech === 'photoguess';
  const answerWord = isPhoto ? H.secret.answer : H.secret.word;
  const photoHit = isPhoto && (H.secret.alts || [answerWord]).some(a => hiveKey(t) === hiveKey(a));
  if (photoHit || (!isPhoto && (gk(t) === gk(answerWord) || (SYN[answerWord] || []).some(a => gk(t) === gk(a))))) {
    // v75: التخمين الصحيح نفسه يظهر في قائمة التخمينات بعلامة ✅ فلا يبدو مفقودًا
    g.guesses.push({ id: uid(), n: (g.guessSeq = (g.guessSeq || 0) + 1), pid: from,
      name: p ? p.name : 'لاعب', emoji: p ? p.emoji : '🙂', text: t, ok: true });
    const remain = Math.max(0, (g.endsAt - Date.now()) / 1000);
    // تحدي الصور: ١٠ نقاط والصورة مموّهة تنقص مع الوضوح حتى ٣
    const pts = isPhoto ? Math.max(3, Math.round(3 + remain / g.dur * 7))
      : 3 + Math.round(remain / g.dur * 5);
    g.winnerId = from; g.winPts = pts; g.winnerAt = Date.now(); // لحظة وصول أول صح للمضيف
    return revealRound(); // تقفل الجولة فورًا عند الكل
  }
  g.guesses.push({ id: uid(), n: (g.guessSeq = (g.guessSeq || 0) + 1), pid: from,
    name: p ? p.name : 'لاعب', emoji: p ? p.emoji : '🙂', text: t });
  if (g.guesses.length > 60) g.guesses.shift();
  pushState();
}
function snapshotRanks() {
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  S.prevRanks = {}; sorted.forEach((p, i) => S.prevRanks[p.id] = i + 1);
}
function applyScores(delta, opts) {
  opts = opts || {};
  if (!isHost || !S || !S.game) return 1; // لا جوال يحسب لحاله: المضيف وحده
  const g = S.game;
  const entryId = opts.entryId || ('round:' + (g.instanceId || g.roundId || ''));
  const ledgers = ensureGameLedgers();
  if (!ledgers[g.id]) ledgers[g.id] = { gameId: g.id, title: g.title || gameLedgerTitle(g.id), entries: [] };
  ledgers[g.id].title = g.title || ledgers[g.id].title;
  const ledger = ledgers[g.id].entries;
  const existing = ledger.find(e => e.id === entryId);
  if (existing && !opts.replace) {
    rebuildScoresFromLedger();
    return existing.mult || 1; // نفس الجولة لا تُحسب مرتين مهما تكرر البث/الاستئناف
  }
  if (!existing) snapshotRanks();
  const mult = existing ? (existing.mult || 1) : (g.final ? 2 : 1); // ×2 الجولة الأخيرة مرة واحدة
  const base = cleanDelta(delta);
  const applied = {};
  Object.entries(base).forEach(([pid, pts]) => { applied[pid] = Math.round(pts * mult * 10000) / 10000; });
  upsertLedgerEntry(ledger, { id: entryId, kind: opts.kind || 'round', gameId: g.id, title: g.title || '', mech: g.mech,
    roundId: g.roundId || g.instanceId || '', instanceId: g.instanceId || '', round: g.round, baseDelta: base, delta: applied, mult,
    statsDone: existing ? !!existing.statsDone : false, at: existing ? existing.at : Date.now() }, !!opts.replace);
  syncFlatScoreLedger();
  if (!existing) captureGalleryEntry(entryId, applied);
  g.scoreEntryId = entryId;
  rebuildScoresFromLedger();
  return mult;
}
// ---------- «اسم حيوان جماد»: جمع وتصحيح ----------
function lettersSubmitAction(from, data) {
  const g = S.game;
  if (g.participants && !g.participants.includes(from)) return; // المتأخر يتفرج حتى الجولة التالية
  if (!['play','collect'].includes(g.sub)) return;
  if (data.roundId && g.roundId && data.roundId !== g.roundId) return; // إجابة جولة سابقة
  if (!data.keep) {
    const arr = Array.isArray(data.answers) ? data.answers : [];
    H.answers[from] = g.cats.map((_, i) => String(arr[i] || '').trim().slice(0, 40));
  } else if (!H.answers[from]) H.answers[from] = g.cats.map(() => '');
  if (data.draft) return; // حفظ تلقائي صامت: لا عدّاد ولا بث، حتى لا تضيع الإجابات إن ضاع الـflush
  H.answerAt = H.answerAt || {}; H.answerAt[from] = Date.now();
  if (!g.submitted.includes(from)) g.submitted.push(from);
  const filledAll = (H.answers[from] || []).every(t => lettersPrelim(t, g.letter)); // ستوب: كل إجابات الضاغط مقبولة مبدئيًا عند المضيف
  if (g.sub === 'play' && data.stop && g.cfg && g.cfg.stop && filledAll)
    return beginLettersCollect('stop', from);
  if (g.sub === 'collect' && allSubmitted()) return judgeLetters();
  if (g.sub === 'play' && allSubmitted()) return judgeLetters();
  return pushState(); // patch نحيف: عدّاد/حالة فقط، نصوص الإجابات عند المضيف
}
function beginLettersCollect(reason, stopBy) {
  const g = S.game;
  if (!g || g.mech !== 'letters' || g.sub !== 'play') return;
  g.sub = 'collect'; g.collectReason = reason; g.stopBy = stopBy || null;
  g.dur = 2; g.endsAt = Date.now() + 1800; // مهلة جمع قصوى 1.8 ثانية ثم مراجعة تلقائية
  if (reason === 'stop' && stopBy) {
    const p = playerById(stopBy);
    g.stopRound = { stoppedBy: stopBy, stoppedAt: Date.now(), roundId: g.roundId || '',
      name: p ? p.name : '', emoji: p ? p.emoji : '' };
    broadcastStopRound(g.stopRound); // حدث فوري: قفل+blur+flush عند الكل قبل وصول الحالة
    applyLettersStop(g.stopRound); // المضيف نفسه (self:false فلا يصله بثه)
  }
  fx('whistle'); pushState();
}
function recomputeLettersJudge(g) {
  const entries = (g.judge && g.judge.entries) || [];
  const groups = {};
  entries.forEach(e => {
    e.pts = 0;
    if (e.accepted && !e.pending && (e.valid || e.decidedBy) && e.key) {
      const k = e.catIdx + '|' + e.key;
      (groups[k] = groups[k] || []).push(e);
    }
  });
  Object.values(groups).forEach(gr => gr.forEach(e => {
    e.duplicate = gr.length > 1;
    e.pts = gr.length > 1 ? 5 : 10;
  }));
  entries.forEach(e => { if (!e.accepted || e.pending || !(e.valid || e.decidedBy)) e.duplicate = false; });
  const raw = {};
  entries.forEach(e => { raw[e.pid] = (raw[e.pid] || 0) + e.pts; });
  // خصم المساعدة: 10 عن كل فئة استُخدمت فيها، والمجموع لا ينزل تحت الصفر.
  // يُعاد حسابه مع كل تعديل مضيف على نفس قيد السجل، فلا يتكرر الخصم أبدًا.
  const delta = {}, helpInfo = {};
  Object.keys(raw).forEach(pid => {
    const count = lettersHelpCount(g, pid);
    delta[pid] = Math.max(0, raw[pid] - 10 * count);
    if (count) helpInfo[pid] = { count, raw: raw[pid], deduct: raw[pid] - delta[pid] };
  });
  if (g.judge) { g.judge.delta = delta; g.judge.help = helpInfo; }
  return delta;
}
function judgeLetters() {
  if (!isHost) return;
  const g = S.game;
  if (!g || g.mech !== 'letters' || g.sub === 'reveal' || g.scored) return; g.scored = true;
  const pids = (g.participants && g.participants.length ? g.participants : S.players.map(p=>p.id)).filter(id => playerById(id));
  const entries = [];
  g.cats.forEach((cat, catIdx) => {
    pids.forEach(pid => {
      const p = playerById(pid);
      const text = String(((H.answers[pid] || [])[catIdx]) || '').trim();
      const valid = lettersValid(text, g.letter);
      const judged = lettersJudgeWord(text, cat, g.letter);
      entries.push({ pid, name: p ? p.name : 'لاعب', emoji: p ? p.emoji : '🙂',
        cat, catIdx, text, key: lettersKey(text), valid, accepted: judged.accepted,
        pending: !!judged.pending, verdict: judged.verdict, reason: judged.reason,
        decidedBy: null, duplicate: false, pts: 0, votes: {} });
    });
  });
  g.judge = { entries, delta: {}, mult: 1 };
  const delta = recomputeLettersJudge(g);
  const mult = applyScores(delta); // نقاط تلقائية للصدارة فورًا، بلا اعتماد يدوي
  g.judge.mult = mult;
  recordRoundStats(delta);
  const rows = S.players.filter(p => pids.includes(p.id))
    .map(p => ({ pid: p.id, pts: delta[p.id] || 0 })).sort((a, b) => b.pts - a.pts)
    .map(({ pid, pts }) => { const p = playerById(pid);
      return { label: p ? `${p.emoji} ${p.name}` : 'لاعب', detail: '', pts }; });
  g.sub = 'reveal'; g.endsAt = null; g.reveal = { rows, delta, mult };
  g.revealNote = g.stopRound ? lettersStopBannerText(g.stopRound) : '';
  sndWhistle(); pushState();
}
function lettersHelpAction(from, data) {
  const g = S.game;
  if (!g || g.mech !== 'letters' || g.sub !== 'play') return;
  if (g.participants && !g.participants.includes(from)) return;
  if (data.roundId && g.roundId && data.roundId !== g.roundId) return;
  const catIdx = Number(data.catIdx);
  const cat = (g.cats || [])[catIdx]; if (!cat) return;
  g.helpUsed = g.helpUsed || {};
  const used = Array.isArray(g.helpUsed[from]) ? g.helpUsed[from] : (g.helpUsed[from] = []);
  const reject = msg => { if (from === me.id) toast(msg); else sendPriv(from, 'card-msg', { msg }); };
  if (used.includes(catIdx)) return reject('استخدمت مساعدة «' + cat + '» في هذه الجولة 💡');
  const word = lettersHelpExample(cat, g.letter);
  if (!word) return reject(lettersCatId(cat)
    ? 'ما عندنا مثال مساعدة لـ«' + cat + '» بحرف ' + g.letter + ' — بلا خصم 💡'
    : 'المساعدة للفئات المعروفة فقط — «' + cat + '» بلا خصم 💡');
  used.push(catIdx);
  // المثال خاص بصاحبه وحده ويُحفظ عند المضيف لإعادة إرساله عند تحديث/انقطاع،
  // وينتقل مع نسخة المساعدين فلا يضيع الخصم ولا يتكرر عند الترقية.
  H.secret = H.secret || {}; H.secret.priv = H.secret.priv || {};
  const prev = H.secret.priv[from] && H.secret.priv[from]['letters-help'];
  const items = (prev && prev.roundId === (g.roundId || '') && prev.items) ? { ...prev.items } : {};
  items[catIdx] = word;
  H.secret.priv[from] = { ...(H.secret.priv[from] || {}),
    'letters-help': { roundId: g.roundId || '', items } };
  if (from === me.id) priv['letters-help'] = H.secret.priv[from]['letters-help'];
  else sendPriv(from, 'letters-help', H.secret.priv[from]['letters-help']);
  pushState(); // helpUsed عام (أي فئة فقط، بلا الكلمة) حتى يبقى الزر مقفلًا بعد تحديث
  scheduleHostSync(true);
}
function applyLettersJudge() {
  const g = S.game;
  const delta = recomputeLettersJudge(g);
  const mult = applyScores(delta, { replace: true });
  if (g.judge) g.judge.mult = mult;
  if (g.reveal) { g.reveal.delta = delta; g.reveal.mult = mult;
    g.reveal.rows.forEach(r => { const pl = S.players.find(x => `${x.emoji} ${x.name}` === r.label);
      if (pl) r.pts = delta[pl.id] || 0; });
    g.reveal.rows.sort((a, b) => b.pts - a.pts); }
  pushState();
}
function lettersVoteAction(from, data) {
  const g = S.game;
  if (!g || g.mech !== 'letters' || g.sub !== 'reveal' || !g.judge) return;
  if (data.roundId && g.roundId && data.roundId !== g.roundId) return;
  const e = g.judge.entries[Number(data.idx)];
  if (!e || !e.pending || e.pid === from) return; // صاحب الإجابة لا يصوّت لنفسه
  const pool = (g.participants && g.participants.length ? g.participants : S.players.map(p => p.id))
    .filter(id => id !== e.pid && playerById(id));
  if (!pool.includes(from)) return;
  e.votes = e.votes || {}; e.votes[from] = !!data.accepted;
  const yes = Object.values(e.votes).filter(Boolean).length;
  const no = Object.values(e.votes).length - yes;
  // أغلبية حاسمة: تجاوز نصف المؤهلين، أو اكتمل التصويت بلا تعادل.
  // التعادل أو غياب التصويت: يبقى معلّقًا ويحسمه المضيف بأزراره.
  if (yes * 2 > pool.length || (yes + no >= pool.length && yes > no)) {
    e.accepted = true; e.pending = false; e.decidedBy = 'vote';
    e.reason = `✅ صح بتصويت اللاعبين (${yes}–${no})`;
  } else if (no * 2 > pool.length || (yes + no >= pool.length && no > yes)) {
    e.accepted = false; e.pending = false; e.decidedBy = 'vote';
    e.reason = `❌ غلط بتصويت اللاعبين (${yes}–${no})`;
  } else e.reason = `❓ تصويت اللاعبين (${yes}–${no})`;
  applyLettersJudge();
}
function lettersToggleAction(from, data) {
  const g = S.game;
  if (!isAnyHostId(from)) return; // تعديل سريع للمضيفين فقط (حتى 5)
  if (!g || g.mech !== 'letters' || g.sub !== 'reveal' || !g.judge) return;
  if (data.roundId && g.roundId && data.roundId !== g.roundId) return;
  const e = g.judge.entries[Number(data.idx)];
  if (!e || !e.text) return; // المضيف يقدر يقبل يدويًا حتى لو أخطأ التطبيع/الحرف
  e.accepted = !!data.accepted; e.decidedBy = from; e.pending = false;
  e.reason = e.accepted ? '✅ صح بقرار المضيف' : '❌ غلط بقرار المضيف';
  // تعديل المضيف يعيد كتابة قيد الجولة نفسه في السجل ويبث المجاميع الجديدة،
  // لا زيادة/نقصان فوق القديم عند أي جوال.
  applyLettersJudge();
}

// ---------- «ممنوع الحرف»: فحص واعتماد زلّة ----------
function recomputeTrapJudge(g) {
  const entries = (g.trapJudge && g.trapJudge.entries) || [];
  const anySlip = entries.some(e => e.status === 'slip');
  const delta = {};
  entries.forEach(e => {
    e.pts = e.status === 'clean' ? 3 + (anySlip ? 1 : 0) : 0;
    delta[e.pid] = e.pts;
  });
  if (g.trapJudge) { g.trapJudge.delta = delta; g.trapJudge.anySlip = anySlip; }
  return delta;
}
function trapRows(g) {
  const mult = (g.trapJudge && g.trapJudge.mult) || 1;
  return [...((g.trapJudge && g.trapJudge.entries) || [])]
    .sort((a, b) => b.pts - a.pts)
    .map(e => ({ label: `${e.emoji} ${e.name}`,
      detail: e.status === 'clean' ? 'جملة سليمة ✅' : e.status === 'slip' ? `زلّة: فيها حرف «${g.bannedLetter}» ⛔` : 'جملة ناقصة/قصيرة — لا نقاط',
      pts: e.pts }));
}
function revealLetterTrap() {
  const g = S.game;
  const pids = (g.participants && g.participants.length ? g.participants : S.players.map(p => p.id))
    .filter(id => playerById(id));
  const entries = pids.map(pid => {
    const p = playerById(pid), judged = trapJudgeText(H.answers[pid] || '', g.bannedLetter);
    return { pid, name: p ? p.name : 'لاعب', emoji: p ? p.emoji : '🙂', ...judged,
      autoStatus: judged.status, decision: null, decidedBy: null, pts: 0 };
  });
  g.trapJudge = { entries, delta: {}, decisions: {}, mult: 1, anySlip: false };
  const delta = recomputeTrapJudge(g);
  const mult = applyScores(delta);
  g.trapJudge.mult = mult;
  recordRoundStats(delta);
  g.sub = 'reveal'; g.endsAt = null;
  g.reveal = { rows: trapRows(g), delta, mult };
  g.revealNote = `الحرف الممنوع: «${g.bannedLetter}» — السليم ٣ نقاط${g.trapJudge.anySlip ? ' + نقطة إضافية لوجود زلّة' : ''}`;
  sndWhistle(); pushState();
}
function trapDecisionAction(from, data) {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'lettertrap' || g.sub !== 'reveal' || !g.trapJudge) return;
  if (data.roundId && data.roundId !== (g.roundId || g.instanceId)) return;
  const pid = data.pid, decision = data.decision;
  if (!['approve','cancel'].includes(decision)) return;
  g.trapJudge.decisions = g.trapJudge.decisions || {};
  const reject = msg => { if (from !== me.id) sendPriv(from, 'card-msg', { msg }); else toast(msg); };
  if (g.trapJudge.decisions[pid]) return reject('حُسمت هذه الزلّة أصلًا — أول قرار مضيف يقفلها');
  const entry = g.trapJudge.entries.find(e => e.pid === pid);
  if (!entry || entry.autoStatus !== 'slip') return reject('هذه ليست زلّة قابلة للاعتماد أو الإلغاء');
  g.trapJudge.decisions[pid] = { decision, by: from, at: Date.now(), roundId: g.roundId || g.instanceId };
  entry.decision = decision; entry.decidedBy = from;
  entry.status = decision === 'cancel' ? 'clean' : 'slip';
  const delta = recomputeTrapJudge(g);
  const mult = applyScores(delta, { replace: true }); // قيد الجولة نفسه، لا تكرار
  g.trapJudge.mult = mult;
  g.reveal = { rows: trapRows(g), delta, mult };
  g.revealNote = `الحرف الممنوع: «${g.bannedLetter}» — السليم ٣ نقاط${g.trapJudge.anySlip ? ' + نقطة إضافية لوجود زلّة' : ''}`;
  pushState();
}
// ---------- «المعلومة الكاذبة»: كتابة سرية ثم دور لكل صاحب جمل ----------
function cleanSpotEntry(data) {
  const sentences = Array.isArray(data && data.sentences)
    ? data.sentences.slice(0, 3).map(x => String(x || '').trim().slice(0, 140)) : [];
  const lieIndex = Number(data && data.lieIndex);
  if (sentences.length !== 3 || sentences.some(x => trapNorm(x).replace(/ /g, '').length < 3)) return null;
  if (new Set(sentences.map(x => trapNorm(x))).size !== 3) return null; // ثلاث جمل مختلفة فعلًا
  if (!Number.isInteger(lieIndex) || lieIndex < 0 || lieIndex > 2) return null;
  return { sentences, lieIndex };
}
function spotSubmitAction(from, data) {
  const g = S.game;
  if (!g || g.mech !== 'spotlie' || g.sub !== 'write') return;
  if (g.participants && !g.participants.includes(from)) return; // متأخر يتفرج
  if (data.roundId && data.roundId !== (g.roundId || g.instanceId)) return;
  if (g.endsAt && Date.now() > g.endsAt + 1500) return;
  const entry = cleanSpotEntry(data);
  H.secret = H.secret || {}; H.secret.spotEntries = H.secret.spotEntries || {}; H.secret.spotDrafts = H.secret.spotDrafts || {};
  if (data.draft) {
    if (entry && g.submitted.includes(from)) H.secret.spotEntries[from] = entry; // تحديث بعد إرسال
    else if (entry) H.secret.spotDrafts[from] = entry;
    return;
  } // مسودة كاملة صامتة عند المضيف فقط
  if (!entry) return;
  H.secret.spotEntries[from] = entry; delete H.secret.spotDrafts[from];
  H.answerAt = H.answerAt || {}; H.answerAt[from] = Date.now();
  if (!g.submitted.includes(from)) g.submitted.push(from);
  if (allSubmitted()) return beginSpotTurns();
  return pushState(); // عدّاد فقط؛ الجمل والفبركة عند المضيف ولا تُبث
}
function beginSpotTurns() {
  if (!isHost) return;
  const g = S.game; if (!g || g.mech !== 'spotlie' || g.sub !== 'write') return;
  H.secret = H.secret || {}; H.secret.spotEntries = H.secret.spotEntries || {}; H.secret.spotDrafts = H.secret.spotDrafts || {};
  // مسودة كاملة لم تُرسل قبل انتهاء الوقت تُعتمد، والناقص يُتخطى دون تجميد
  Object.entries(H.secret.spotDrafts).forEach(([pid, entry]) => {
    if (!H.secret.spotEntries[pid] && cleanSpotEntry(entry)) H.secret.spotEntries[pid] = entry;
  });
  const participants = (g.participants || []).filter(id => playerById(id));
  g.spot = g.spot || { completed: [], skipped: [], totalDelta: {}, stats: {} };
  g.spot.queue = participants.filter(id => H.secret.spotEntries[id]);
  g.spot.skipped = participants.filter(id => !H.secret.spotEntries[id]);
  g.spot.completed = []; g.spot.totalDelta = {}; g.spot.stats = {};
  startNextSpotTurn();
}
function startNextSpotTurn() {
  const g = S.game; if (!g || g.mech !== 'spotlie') return;
  H.secret = H.secret || {}; H.secret.spotEntries = H.secret.spotEntries || {};
  while (g.spot.queue.length) {
    const ownerId = g.spot.queue[0];
    const entry = H.secret.spotEntries[ownerId];
    if (!playerById(ownerId) || !entry) {
      g.spot.queue.shift();
      if (!g.spot.skipped.includes(ownerId)) g.spot.skipped.push(ownerId);
      continue;
    }
    const order = shuffle([0, 1, 2]); // ترتيب معروض ثابت لهذا الدور عند كل الأجهزة والتلفزيون
    H.secret.spotOrder = order;
    H.secret.spotLieDisplay = order.indexOf(entry.lieIndex);
    H.votes = {};
    g.spot.ownerId = ownerId;
    g.spot.turnId = (g.instanceId || '') + ':' + ownerId;
    g.spot.options = order.map(i => entry.sentences[i]);
    g.spot.turnReveal = null;
    g.sub = 'vote'; g.submitted = [];
    g.dur = (g.cfg && g.cfg.voteDur) || 30;
    g.endsAt = Date.now() + g.dur * 1000;
    g.prompt = 'أي جملة هي الفبركة؟';
    pushState(); return;
  }
  finishSpotLie();
}
function spotVoteAction(from, data) {
  const g = S.game;
  if (!g || g.mech !== 'spotlie' || g.sub !== 'vote' || !g.spot) return;
  if (g.participants && !g.participants.includes(from)) return;
  if (from === g.spot.ownerId) return; // صاحب الجمل لا يصوت على نفسه
  if (data.turnId && data.turnId !== g.spot.turnId) return;
  if (g.endsAt && Date.now() > g.endsAt + 1500) return;
  const value = Number(data.value);
  if (!Number.isInteger(value) || value < 0 || value > 2 || H.votes[from] != null) return;
  H.votes[from] = value; H.answerAt = H.answerAt || {}; H.answerAt[from] = Date.now();
  if (!g.submitted.includes(from)) g.submitted.push(from);
  if (allSubmitted()) return revealSpotTurn();
  return pushState(); // عدّاد فقط؛ الأصوات عند المضيف حتى الكشف
}
function revealSpotTurn() {
  if (!isHost) return;
  const g = S.game;
  if (!g || g.mech !== 'spotlie' || g.sub !== 'vote' || !g.spot || !g.spot.ownerId) return;
  const ownerId = g.spot.ownerId, lieIndex = H.secret.spotLieDisplay;
  const votes = { ...(H.votes || {}) };
  const delta = {};
  Object.entries(votes).forEach(([pid, value]) => {
    if (value === lieIndex) delta[pid] = 2;
    else delta[ownerId] = (delta[ownerId] || 0) + 1; // نقطة خداع عن كل مصوّت غلط
  });
  g.spot.turnReveal = { ownerId, turnId: g.spot.turnId, options: [...(g.spot.options || [])],
    lieIndex, votes, delta, mult: g.final ? 2 : 1, approvedBy: null, approvedAt: null };
  g.sub = 'turn-reveal'; g.endsAt = null;
  sndWhistle(); pushState();
}
function spotApproveAction(from, data) {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'spotlie' || g.sub !== 'turn-reveal' || !g.spot || !g.spot.turnReveal) return false;
  if (data.turnId && data.turnId !== g.spot.turnId) return false;
  const tr = g.spot.turnReveal;
  if (tr.approvedBy) {
    if (from !== me.id) sendPriv(from, 'card-msg', { msg: 'اعتُمدت نتيجة هذا الدور أصلًا' });
    return true;
  }
  const entryId = 'round:' + (g.instanceId || '') + ':spot:' + tr.ownerId;
  const mult = applyScores(tr.delta, { entryId, kind: 'subround' }); // قيد فرعي لكل صاحب دور
  tr.mult = mult; tr.approvedBy = from; tr.approvedAt = Date.now();
  if (!g.spot.completed.includes(tr.ownerId)) {
    g.spot.completed.push(tr.ownerId);
    Object.entries(tr.delta).forEach(([pid, pts]) => {
      g.spot.totalDelta[pid] = (g.spot.totalDelta[pid] || 0) + pts;
      const st = g.spot.stats[pid] || (g.spot.stats[pid] = { correct: 0, deceived: 0 });
      if (pid === tr.ownerId) st.deceived += pts;
      else if (pts === 2) st.correct++;
    });
    recordRoundStats(tr.delta);
  }
  pushState(); return true;
}
function spotNextAction(from, data) {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'spotlie' || g.sub !== 'turn-reveal' || !g.spot) return;
  if (data.turnId && data.turnId !== g.spot.turnId) return;
  if (!g.spot.turnReveal || !g.spot.turnReveal.approvedBy) {
    if (from !== me.id) sendPriv(from, 'card-msg', { msg: 'اعتمد نتيجة الدور أولًا ثم انتقل للتالي' });
    else toast('اعتمد نتيجة الدور أولًا ثم انتقل للتالي');
    return;
  }
  g.spot.queue = (g.spot.queue || []).filter(id => id !== g.spot.ownerId);
  g.spot.ownerId = null; g.spot.options = null; g.spot.turnReveal = null; g.spot.turnId = '';
  startNextSpotTurn();
}
function finishSpotLie() {
  const g = S.game; if (!g || g.mech !== 'spotlie') return;
  const participants = (g.participants || []).filter(id => playerById(id));
  const total = (g.spot && g.spot.totalDelta) || {};
  const rows = participants.map(pid => {
    const p = playerById(pid), st = (g.spot.stats || {})[pid] || {};
    const bits = [];
    if (st.correct) bits.push(`كشف الفبركة ${st.correct} مرة`);
    if (st.deceived) bits.push(`خدع ${st.deceived} مصوّت`);
    if ((g.spot.skipped || []).includes(pid)) bits.push('تُخطي دوره لعدم اكتمال جُمَله');
    return { label: p ? `${p.emoji} ${p.name}` : 'لاعب', detail: bits.join(' · '), pts: total[pid] || 0 };
  }).sort((a, b) => b.pts - a.pts);
  g.scored = true; g.sub = 'reveal'; g.endsAt = null; g.submitted = [];
  g.reveal = { rows, delta: { ...total }, mult: g.final ? 2 : 1 };
  g.revealNote = 'المصيب نقطتان، وصاحب الجمل نقطة خداع عن كل مصوّت غلط';
  sndWhistle(); pushState();
}
// ---------- «العدّاد العكسي»: دور يلف بين داخل الموقع فقط ----------
// نظام النقاط الموثق بالواجهة: إجابة مقبولة +١ وتمرير فوري، المكررة بعد التطبيع
// تُرفض دون تمرير ولا عقوبة. عقوبة الخروج: المنفجر يخرج وتستمر الجولة حتى ناجٍ
// أخير يأخذ +٣. عقوبة الخصم: أول انفجار ينهي الجولة، المنفجر يُخصم نقاط العقوبة
// وبقية الأحياء +٢. صاحب الدور إن صار برا الموقع بعد مهلة الحضور يُتخطى دون
// عقوبة، ولا يُسند الدور أبدًا للاعب برا أو متأخر أو شاشة تلفزيون.
function hotInsideAlive(g) {
  return (g.hot.alive || []).filter(id => { const p = playerById(id); return p && p.online !== false; });
}
function hotNextId(g, fromId) {
  const order = g.hot.order || [];
  const start = Math.max(0, order.indexOf(fromId));
  for (let i = 1; i <= order.length; i++) {
    const id = order[(start + i) % order.length];
    const p = playerById(id);
    if (id !== fromId && g.hot.alive.includes(id) && p && p.online !== false) return id;
  }
  return null;
}
function hotStartTurn(g, pid) {
  g.hot.currentId = pid;
  g.hot.turnNo = (g.hot.turnNo || 0) + 1;
  g.hot.turnId = (g.instanceId || '') + ':t' + g.hot.turnNo;
  g.sub = 'play'; g.dur = (g.cfg && g.cfg.dur) || 10;
  g.endsAt = Date.now() + g.dur * 1000;
}
function hotPassTurn(g, fromId) {
  const next = hotNextId(g, fromId);
  if (!next) return finishHotRound('one-inside'); // بقي داخل واحد: نقاط الإجابات فقط
  hotStartTurn(g, next);
  pushState();
}
function hotAnswerAction(from, data) {
  const g = S.game;
  if (!g || g.mech !== 'hotpotato' || g.sub !== 'play' || !g.hot) return;
  if (!g.participants || !g.participants.includes(from)) return; // متأخر يتفرج
  if (from !== g.hot.currentId) return; // الدور لغيرك
  if (data.turnId && data.turnId !== g.hot.turnId) return; // إجابة دور سابق/مكررة
  const reject = msg => rejectAnswer(from, msg, 'ans-in');
  if (g.endsAt && Date.now() > g.endsAt + 500) return explodeHot(from); // وصلت بعد الانفجار
  const text = String(data.text || '').trim().slice(0, 60);
  const key = hiveKey(text);
  if (!key || key.replace(/ /g,'').length < 2) return reject('اكتب إجابة كاملة — العدّاد ما يمرر بفراغ 💣');
  if ((g.hot.answers || []).some(a => a.key === key))
    return reject(`«${text}» انقالت قبل — جرّب غيرها بسرعة! العدّاد ما تحرك 💣`);
  if (!catAnswerOk(g.prompt, text))
    return reject(`«${text}» مو من الفئة — ${g.prompt} 💣 العدّاد ما تحرك، جرّب غيرها بسرعة!`);
  const p = playerById(from);
  g.hot.answers.push({ id: uid(), pid: from, name: p ? p.name : 'لاعب', emoji: p ? p.emoji : '🙂', text, key });
  g.hot.delta[from] = (g.hot.delta[from] || 0) + 1; // نقطة الإجابة المقبولة
  fx('buzz');
  if (g.hot.answers.length >= 40) return finishHotRound('cap'); // سقف يمنع جولة لا نهائية
  hotPassTurn(g, from); // اعتماد المضيف يمرر فورًا بمؤقت جديد وturnId جديد
}
function explodeHot(pid) {
  const g = S.game;
  if (!isHost || !g || g.mech !== 'hotpotato' || g.sub !== 'play' || !g.hot) return;
  if (pid !== g.hot.currentId || !g.hot.alive.includes(pid)) return;
  const cfg = g.cfg || {};
  g.hot.exploded = { pid, turnId: g.hot.turnId, at: Date.now(), cancelled: false, penalty: cfg.penalty || 'out' };
  g.hot.lastBoomTurnId = g.hot.turnId;
  if (cfg.penalty === 'points') {
    g.hot.delta[pid] = (g.hot.delta[pid] || 0) - (cfg.points || 3);
    g.hot.alive.filter(id => id !== pid).forEach(id => { g.hot.delta[id] = (g.hot.delta[id] || 0) + 2; });
    g.hot.finishedReason = 'points-boom'; // أول انفجار ينهي جولة الخصم
  } else {
    g.hot.alive = g.hot.alive.filter(id => id !== pid);
    if (!g.hot.dead.includes(pid)) g.hot.dead.push(pid);
    if (g.hot.alive.length === 1) {
      g.hot.survivorId = g.hot.alive[0];
      g.hot.delta[g.hot.survivorId] = (g.hot.delta[g.hot.survivorId] || 0) + 3;
      g.hot.finishedReason = 'survivor';
    } else if (!g.hot.alive.length) g.hot.finishedReason = 'none-left';
  }
  g.sub = 'boom'; g.dur = 3; g.endsAt = Date.now() + 3000; // وقفة انفجار مرئية قبل التالي/الكشف
  fx('boom'); pushState();
}
function advanceAfterBoom() {
  const g = S.game;
  if (!isHost || !g || g.mech !== 'hotpotato' || g.sub !== 'boom' || !g.hot) return;
  if (g.hot.finishedReason) return finishHotRound(g.hot.finishedReason);
  const fromId = g.hot.exploded ? g.hot.exploded.pid : g.hot.currentId;
  const next = hotNextId(g, fromId) || hotInsideAlive(g)[0] || null;
  if (!next) return finishHotRound('one-inside');
  hotStartTurn(g, next);
  pushState();
}
function hotRows(g) {
  const mult = (g.hot && g.hot.mult) || 1;
  return [...(g.participants || [])].filter(id => playerById(id)).map(pid => {
    const p = playerById(pid);
    const ans = (g.hot.answers || []).filter(a => a.pid === pid).length;
    const bits = [`${ans} إجابة مقبولة`];
    if (g.hot.survivorId === pid) bits.push('الناجي الأخير +٣ 🏆');
    if (g.hot.exploded && g.hot.exploded.pid === pid && !g.hot.exploded.cancelled)
      bits.push(g.cfg && g.cfg.penalty === 'points' ? `انفجر عليه العدّاد −${g.cfg.points} 💥` : 'انفجر عليه العدّاد وخرج 💥');
    if (g.hot.exploded && g.hot.exploded.pid === pid && g.hot.exploded.cancelled)
      bits.push('أُلغي الانفجار بقرار مضيف ↩️');
    if ((g.hot.dead || []).includes(pid) && !(g.hot.exploded && g.hot.exploded.pid === pid)) bits.push('خرج بانفجار سابق');
    return { label: p ? `${p.emoji} ${p.name}` : 'لاعب', detail: bits.join(' · '), pts: (g.hot.delta || {})[pid] || 0 };
  }).sort((a, b) => b.pts - a.pts);
}
function finishHotRound(reason) {
  const g = S.game;
  if (!isHost || !g || g.mech !== 'hotpotato' || g.sub === 'reveal' || !g.hot) return;
  g.hot.finishedReason = g.hot.finishedReason || reason || 'host-end';
  const delta = { ...(g.hot.delta || {}) };
  const mult = applyScores(delta); // قيد roundId واحد: إعادة البث/التحديث لا تكرره
  g.hot.mult = mult;
  recordRoundStats(delta);
  g.scored = true; g.sub = 'reveal'; g.endsAt = null;
  g.reveal = { rows: hotRows(g), delta, mult };
  const ex = g.hot.exploded && playerById(g.hot.exploded.pid);
  g.revealNote = g.hot.finishedReason === 'survivor'
    ? `بقي ناجٍ واحد وأخذ +٣ — كل إجابة مقبولة بنقطة`
    : g.hot.finishedReason === 'points-boom'
      ? `انفجر العدّاد على ${ex ? ex.name : 'لاعب'} فخُصم ${g.cfg.points} وأخذ بقية الأحياء +٢`
      : 'انتهت الجولة — كل إجابة مقبولة بنقطة';
  sndWhistle(); pushState();
}
function hotUndoBoom(g) {
  const ex = g.hot.exploded; if (!ex || ex.cancelled) return false;
  const pid = ex.pid, cfg = g.cfg || {};
  if (ex.penalty === 'points') {
    g.hot.delta[pid] = (g.hot.delta[pid] || 0) + (cfg.points || 3);
    g.hot.alive.filter(id => id !== pid).forEach(id => { g.hot.delta[id] = (g.hot.delta[id] || 0) - 2; });
  } else {
    if (!g.hot.alive.includes(pid)) {
      g.hot.alive = (g.hot.order || []).filter(id => id === pid || g.hot.alive.includes(id));
    }
    g.hot.dead = (g.hot.dead || []).filter(id => id !== pid);
    if (g.hot.survivorId) {
      g.hot.delta[g.hot.survivorId] = (g.hot.delta[g.hot.survivorId] || 0) - 3;
      g.hot.survivorId = null;
    }
  }
  ex.cancelled = true;
  g.hot.finishedReason = null;
  return true;
}
function hotSkipTurn(from, turnId) {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'hotpotato' || g.sub !== 'play' || !g.hot) return;
  if (turnId && turnId !== g.hot.turnId) return;
  g.hot.decisions = g.hot.decisions || {};
  if (g.hot.decisions[g.hot.turnId]) return; // أول قرار مضيف يقفل هذا الدور
  g.hot.decisions[g.hot.turnId] = { decision: 'skip', by: from, at: Date.now(), roundId: g.roundId || g.instanceId };
  if (!g.hot.skipped.includes(g.hot.currentId)) g.hot.skipped.push(g.hot.currentId);
  hotPassTurn(g, g.hot.currentId); // تجاوز عالق دون عقوبة
}
function hotDecisionAction(from, data) {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'hotpotato' || !g.hot) return;
  if (data.roundId && data.roundId !== (g.roundId || g.instanceId)) return;
  const reject = msg => { if (from !== me.id) sendPriv(from, 'card-msg', { msg }); else toast(msg); };
  if (data.decision === 'skip') return hotSkipTurn(from, data.turnId);
  if (data.decision !== 'cancel-boom') return;
  const turnId = data.turnId || g.hot.lastBoomTurnId;
  if (!g.hot.exploded || g.hot.exploded.turnId !== turnId) return reject('لا يوجد انفجار بهذا الدور لإلغائه');
  g.hot.decisions = g.hot.decisions || {};
  if (g.hot.decisions[turnId]) return reject('حُسم هذا الانفجار أصلًا — أول قرار مضيف يقفله');
  if (!['boom','reveal'].includes(g.sub)) return reject('إلغاء الانفجار يكون عند وقفة الانفجار أو الكشف');
  g.hot.decisions[turnId] = { decision: 'cancel-boom', by: from, at: Date.now(), roundId: g.roundId || g.instanceId };
  const pid = g.hot.exploded.pid;
  if (!hotUndoBoom(g)) return;
  if (g.sub === 'reveal') {
    // إعادة كتابة قيد الجولة نفسه بالمجاميع المصححة، لا زيادة فوق القديم
    const delta = { ...(g.hot.delta || {}) };
    const mult = applyScores(delta, { replace: true });
    g.hot.mult = mult;
    g.reveal = { rows: hotRows(g), delta, mult };
    g.revealNote = 'أُلغي الانفجار بقرار مضيف — بقيت نقاط الإجابات المقبولة فقط ↩️';
    pushState(); return;
  }
  // وقفة الانفجار: الدور يرجع لصاحبه بمؤقت جديد إن كان داخلًا، وإلا للي بعده داخل
  const p = playerById(pid);
  if (p && p.online !== false && g.hot.alive.includes(pid)) hotStartTurn(g, pid);
  else {
    const next = hotNextId(g, pid) || hotInsideAlive(g)[0] || null;
    if (!next) return finishHotRound('one-inside');
    hotStartTurn(g, next);
  }
  pushState();
}
// صاحب الدور صار برا الموقع بعد مهلة الحضور: يُتخطى دون عقوبة ولا يجمد الجولة
function hotCheckOutside() {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'hotpotato' || g.sub !== 'play' || !g.hot) return false;
  const cur = playerById(g.hot.currentId);
  if (cur && cur.online !== false) return false;
  if (!g.hot.skipped.includes(g.hot.currentId)) g.hot.skipped.push(g.hot.currentId);
  const next = hotNextId(g, g.hot.currentId);
  if (!next) { finishHotRound('one-inside'); return true; }
  hotStartTurn(g, next);
  pushState();
  return true;
}

// ---------- «نفس التفكير»: إجابات سرية ومجموعات متطابقة ----------
// نظام النقاط الموثق بالواجهة: مجموعة تطابق (٢+) = ٣ نقاط لكل عضو، وأكبر مجموعة
// +١ إضافية لكل عضو (المتعادلة بالأكبر تأخذها كلها)، والفردية صفر. دمج مرادف
// قريب للمضيفين الخمسة يعيد حساب قيد الجولة نفسه باستبدال لا زيادة.
function hiveAnswerAction(from, data) {
  const g = S.game;
  if (!g || g.mech !== 'hivemind' || g.sub !== 'play') return;
  if (!g.participants || !g.participants.includes(from)) return; // متأخر يتفرج
  if (g.endsAt && Date.now() > g.endsAt + 1500) return;
  const text = String(data.value || '').trim().slice(0, 60);
  if (data.draft) {
    if (text || !g.submitted.includes(from)) H.answers[from] = text;
    return; // مسودة صامتة عند المضيف فقط؛ لا نص يُبث قبل الإغلاق
  }
  if (!hiveKey(text)) return;
  H.answers[from] = text;
  H.answerAt = H.answerAt || {}; H.answerAt[from] = Date.now();
  if (!g.submitted.includes(from)) g.submitted.push(from);
  if (allSubmitted()) return revealHiveMind();
  return pushState(); // عدّاد فقط؛ الإجابات سرية حتى الإغلاق
}
function recomputeHive(g) {
  const groups = (g.hive && g.hive.groups) || [];
  const matched = groups.filter(gr => gr.pids.length >= 2);
  const maxSize = matched.length ? Math.max(...matched.map(gr => gr.pids.length)) : 0;
  const delta = {};
  groups.forEach(gr => {
    gr.ptsEach = gr.pids.length >= 2 ? 3 + (gr.pids.length === maxSize ? 1 : 0) : 0;
    gr.biggest = gr.pids.length >= 2 && gr.pids.length === maxSize;
    gr.pids.forEach(pid => { delta[pid] = gr.ptsEach; });
  });
  if (g.hive) { g.hive.delta = delta; g.hive.maxSize = maxSize; }
  return delta;
}
function hiveRows(g) {
  return [...((g.hive && g.hive.groups) || [])]
    .sort((a, b) => b.pids.length - a.pids.length || b.ptsEach - a.ptsEach)
    .map(gr => ({ label: gr.label,
      detail: gr.pids.map(pid => { const p = playerById(pid); return p ? `${p.emoji} ${p.name}` : 'لاعب'; }).join('، ') +
        (gr.pids.length >= 2 ? ` — تطابق ${gr.pids.length}${gr.biggest ? ' · أكبر مجموعة +١' : ''}` : ' — فردية'),
      pts: gr.ptsEach, count: gr.pids.length }));
}
function revealHiveMind() {
  const g = S.game;
  if (!isHost || !g || g.mech !== 'hivemind' || g.sub === 'reveal' || g.scored) return;
  g.scored = true;
  const byKey = {};
  (g.participants || []).filter(id => playerById(id)).forEach(pid => {
    const text = String(H.answers[pid] || '').trim();
    const key = hiveKey(text);
    if (!key) return; // فارغ/برا: لا مجموعة ولا نقاط ولا تجميد
    if (!byKey[key]) byKey[key] = { id: 'grp-' + Object.keys(byKey).length, key, label: text, pids: [], texts: {} };
    byKey[key].pids.push(pid);
    byKey[key].texts[pid] = text;
  });
  g.hive = { groups: Object.values(byKey), merges: {}, delta: {}, mult: 1, maxSize: 0 };
  const delta = recomputeHive(g);
  const mult = applyScores(delta);
  g.hive.mult = mult;
  recordRoundStats(delta);
  g.sub = 'reveal'; g.endsAt = null;
  g.reveal = { rows: hiveRows(g), delta, mult };
  g.revealNote = `فئة ${g.catTitle || ''} — التطابق ٣ نقاط لكل عضو، وأكبر مجموعة +١، والفردية صفر`;
  sndWhistle(); pushState();
}
function hiveMergeAction(from, data) {
  const g = S && S.game;
  if (!isHost || !g || g.mech !== 'hivemind' || g.sub !== 'reveal' || !g.hive) return;
  if (data.roundId && data.roundId !== (g.roundId || g.instanceId)) return;
  const reject = msg => { if (from !== me.id) sendPriv(from, 'card-msg', { msg }); else toast(msg); };
  const aId = String(data.a || ''), bId = String(data.b || '');
  if (!aId || !bId || aId === bId) return reject('اختر مجموعتين مختلفتين للدمج');
  const mergeId = (g.roundId || g.instanceId) + ':merge:' + [aId, bId].sort().join('+');
  g.hive.merges = g.hive.merges || {};
  if (g.hive.merges[mergeId]) return reject('هذا الدمج نُفّذ أصلًا — أول اعتماد يقفله');
  const a = g.hive.groups.find(gr => gr.id === aId);
  const b = g.hive.groups.find(gr => gr.id === bId);
  if (!a || !b) return reject('إحدى المجموعتين لم تعد موجودة');
  g.hive.merges[mergeId] = { a: aId, b: bId, by: from, at: Date.now(), roundId: g.roundId || g.instanceId };
  a.pids = [...new Set([...a.pids, ...b.pids])];
  a.texts = { ...a.texts, ...b.texts };
  a.label = a.label + ' / ' + b.label;
  a.merged = true;
  g.hive.groups = g.hive.groups.filter(gr => gr.id !== bId);
  const delta = recomputeHive(g);
  const mult = applyScores(delta, { replace: true }); // قيد الجولة نفسه، لا تكرار
  g.hive.mult = mult;
  g.reveal = { rows: hiveRows(g), delta, mult };
  pushState();
}
function revealRound() {
  if (!isHost) return;
  const g = S.game; if (!g || g.scored || g.sub === 'reveal') return;
  if (g.mech === 'lettertrap') { g.scored = true; return revealLetterTrap(); }
  if (g.mech === 'hotpotato') return finishHotRound('host-end');
  if (g.mech === 'hivemind') return revealHiveMind();
  if (g.mech === 'spotlie') {
    if (g.sub === 'write') return beginSpotTurns();
    if (g.sub === 'vote') return revealSpotTurn();
    return;
  }
  g.scored = true;
  const mech = g.mech, delta = {}, rows = [];
  const name = pid => { const p = playerById(pid); return p ? `${p.emoji} ${p.name}` : 'لاعب'; };
  if (mech === 'majority') {
    const groups = {};
    Object.entries(H.answers).forEach(([pid, v]) => { const k = hiveKey(v); (groups[k] = groups[k] || { label: v, pids: [] }).pids.push(pid); });
    Object.values(groups).sort((a, b) => b.pids.length - a.pids.length).forEach(gr => {
      gr.pids.forEach(pid => delta[pid] = gr.pids.length);
      rows.push({ label: gr.label, detail: gr.pids.map(name).join('، '), pts: gr.pids.length, count: gr.pids.length });
    });
  } else if (mech === 'who') {
    const counts = {};
    Object.values(H.votes).forEach(v => counts[v] = (counts[v] || 0) + 1);
    const max = Math.max(0, ...Object.values(counts));
    const topCount = Object.values(counts).filter(c => c === max).length;
    if (topCount === 1) Object.entries(H.votes).forEach(([pid, v]) => { if (counts[v] === max && max > 0) delta[pid] = 3; });
    Object.entries(counts).sort((a, b) => b[1] - a[1]).forEach(([pid, c]) =>
      rows.push({ label: name(pid), detail: c === max && topCount === 1 ? 'اختيار الأغلبية — مصوّتوه +٣' : '', pts: 0, count: c, pct: Math.round(c / Math.max(1, Object.keys(H.votes).length) * 100) }));
    Object.entries(delta).forEach(([pid, pts]) => rows.push({ label: name(pid), detail: 'اختار الأغلبية', pts }));
    g.revealNote = Object.keys(delta).length ? 'اللي اختاروا الأغلبية أخذوا ٣ نقاط'
      : (Object.keys(H.votes).length ? 'تعادل على القمة — لا نقاط هذه الجولة' : 'ما وصلت أصوات هذه الجولة');
  } else if (mech === 'truthlie') {
    Object.entries(H.votes).forEach(([pid, v]) => { if (v === H.secret.lieIndex) delta[pid] = 3; });
    g.options.forEach((o, i) => rows.push({ label: o, detail: i === H.secret.lieIndex ? '🤥 هذه الكذبة' : '✅ حقيقة', pts: 0,
      count: Object.values(H.votes).filter(v => v === i).length }));
    Object.entries(delta).forEach(([pid, pts]) => rows.push({ label: name(pid), detail: 'كشف الكذبة', pts }));
  } else if (mech === 'five') {
    Object.entries(H.answers).forEach(([pid, v]) => {
      const seen5 = new Set(); const all5 = String(v).split(/[,،;؛\n]|\s+و\s+/).map(s => s.trim()).filter(x => norm(x).replace(/ /g,'').length >= 2 && !seen5.has(norm(x)) && seen5.add(norm(x))).slice(0, 3);
      const items = all5.filter(x => catAnswerOk(g.prompt, x));
      const bad5 = all5.filter(x => !catAnswerOk(g.prompt, x));
      delta[pid] = items.length;
      rows.push({ label: name(pid), detail: (items.join('، ') || '—') + (bad5.length ? ' · مو من الفئة ❌ ' + bad5.join('، ') : ''), pts: items.length });
    });
  } else if (mech === 'closest') {
    const sorted = Object.entries(H.answers).map(([pid, v]) => ({ pid, v: Number(v), d: Math.abs(Number(v) - H.secret.answer) }))
      .filter(x => !isNaN(x.v)).sort((a, b) => a.d - b.d);
    const ptsArr = [5, 3, 1];
    // الفرق الدقيق يحسم، والمتعادلون بنفس الفرق يتقاسمون مجموع نقاط مراكزهم
    // بالتساوي تمامًا (كسور محفوظة في السجل، لا بقايا تضيع ولا تُقرّب لصالح أحد):
    // تعادل أول بين اثنين = (5+3)/2 = 4 لكل واحد، والتالي يأخذ 1.
    sorted.forEach((x, i) => {
      const rank = sorted.findIndex(y => y.d === x.d);
      const tied = sorted.filter(y => y.d === x.d).length;
      let pool = 0; for (let k = rank; k < rank + tied; k++) pool += ptsArr[k] || 0;
      const pts = tied ? Math.round(pool / tied * 10000) / 10000 : 0;
      if (pts) delta[x.pid] = pts;
      rows.push({ label: name(x.pid), detail: `قال ${x.v} (الفرق ${fmtPts(x.d)})${tied > 1 && pts ? ' — تعادل، تقاسم النقاط' : ''}`, pts });
    });
    g.revealNote = `الإجابة الصحيحة: ${H.secret.answer}`;
  } else if (mech === 'auction') {
    const bids = Object.entries(H.answers).map(([pid, v]) => ({ pid, v: Number(v) })).filter(x => Number.isInteger(x.v) && x.v >= 1 && x.v <= (g.auctionMax || 100));
    const counts = {}; bids.forEach(b => counts[b.v] = (counts[b.v] || 0) + 1);
    const valid = bids.filter(b => counts[b.v] === 1).sort((a, b) => b.v - a.v);
    if (valid.length) delta[valid[0].pid] = 10;
    bids.sort((a, b) => b.v - a.v).forEach(b => rows.push({ label: name(b.pid),
      detail: counts[b.v] > 1 ? `عرض ${b.v} — مكرر، التغى ❌` : `عرض ${b.v}`, pts: valid.length && b.pid === valid[0].pid ? 10 : 0 }));
    g.revealNote = valid.length ? `الفائز أعلى عرض فريد: ${valid[0].v}` : (bids.length ? 'كل العروض مكررة! لا فائز' : 'ما وصلت عروض صالحة هذه الجولة');
  } else if (mech === 'emoji') {
    const sorted = Object.entries(H.answers).sort((a, b) => ((H.answerAt||{})[a[0]] || 0) - ((H.answerAt||{})[b[0]] || 0)); // وقت الوصول عند المضيف لا ساعة الجوال
    let rank = 0;
    sorted.forEach(([pid, v]) => {
      const keyOf = x => norm(x).replace(/^ال/,'').replace(/ /g,'');
      const ok = (H.secret.alts || [H.secret.answer]).some(a => keyOf(v.text) === keyOf(a));
      const pts = ok ? Math.max(2, 6 - rank++) : 0;
      if (pts) delta[pid] = pts;
      rows.push({ label: name(pid), detail: v.text, pts });
    });
    g.revealNote = `الكلمة: ${H.secret.answer}`;
  } else if (mech === 'photo') {
    const order = g.photoOrder || Object.keys(H.answers);
    const voteCounts = {}; Object.values(H.votes).forEach(v => voteCounts[v] = (voteCounts[v] || 0) + 1);
    order.forEach((pid, i) => {
      const speed = Math.max(1, 5 - i), votes = (voteCounts[pid] || 0) * 2;
      delta[pid] = speed + votes;
      rows.push({ label: name(pid), detail: `سرعة ${speed} + أصوات ${voteCounts[pid] || 0}`, pts: speed + votes, img: H.answers[pid] });
    });
  } else if (mech === 'photoguess') {
    if (g.winnerId) delta[g.winnerId] = g.winPts;
    rows.push({ label: g.winnerId ? `خمّنها ${name(g.winnerId)} 🎉` : 'ما أحد خمّنها!',
      detail: `الصورة: ${H.secret.answer || ''} · فئة ${g.photo ? g.photo.catTitle : ''}`,
      pts: g.winPts || 0, img: g.photo ? g.photo.img : '' });
    g.revealNote = `الصورة: ${H.secret.answer || ''}`;
  } else if (mech === 'draw' || mech === 'forbidden') {
    if (g.winnerId) { delta[g.winnerId] = g.winPts; delta[g.actorId] = Math.ceil(g.winPts / 2); }
    rows.push({ label: g.winnerId ? `خمّنها ${name(g.winnerId)} 🎉` : 'ما أحد خمّنها!', detail: `الكلمة: ${H.secret.word}`, pts: g.winPts || 0 });
    if (g.winnerId) rows.push({ label: name(g.actorId), detail: mech === 'draw' ? 'الرسّام' : 'الشارح', pts: Math.ceil(g.winPts / 2) });
  }
  const mult = applyScores(delta);
  recordRoundStats(delta);
  g.sub = 'reveal'; g.reveal = { rows, delta, mult };
  sndWhistle();
  pushState();
}
function recordRoundStats(delta) {
  if (!isHost) return;
  const entry = S.game && ensureScoreLedger().find(e => e.id === (S.game.scoreEntryId || ('round:' + (S.game.instanceId || ''))));
  if (entry) { if (entry.statsDone) return; entry.statsDone = true; }
  const pos = Object.entries(delta).filter(([, v]) => v > 0);
  if (!pos.length) return;
  const max = Math.max(...pos.map(([, v]) => v));
  pos.forEach(([pid, v]) => { const t = pStat(pid); t.correct++; if (v === max) t.wins++; });
  const timed = pos.filter(([pid]) => H.answerAt && H.answerAt[pid])
    .sort((a, b) => H.answerAt[a[0]] - H.answerAt[b[0]]);
  if (timed.length) pStat(timed[0][0]).fast++;
  else if (S.game && S.game.winnerId) pStat(S.game.winnerId).fast++;
}
function outVoteReveal() {
  if (!isHost) return;
  const g = S.game;
  const counts = {}; Object.values(H.votes).forEach(v => counts[v] = (counts[v] || 0) + 1);
  const max = Math.max(0, ...Object.values(counts));
  const caught = counts[H.secret.outId] === max && max > 0 &&
    Object.values(counts).filter(c => c === max).length === 1;
  H.secret.caught = caught; H.secret.counts = counts;
  if (caught) {
    const sameCat = shuffle(D.BANKS.out.filter(([c, w]) => c === H.secret.cat && w !== H.secret.word).map(x => x[1]));
    const filler = shuffle(D.BANKS.out.filter(([c, w]) => c !== H.secret.cat && w !== H.secret.word).map(x => x[1]));
    const opts = shuffle([H.secret.word, ...[...sameCat, ...filler].slice(0, 5)]);
    g.sub = 'rescue'; g.endsAt = Date.now() + 30000; g.dur = 30; g.submitted = [];
    H.secret.priv = H.secret.priv || {}; H.secret.priv[H.secret.outId] =
      { ...(H.secret.priv[H.secret.outId] || {}), rescue: { options: opts } };
    pushState(); // الحالة أولًا ثم خيارات الإنقاذ
    sendPriv(H.secret.outId, 'rescue', { options: opts });
  } else outFinal();
}
function outFinal() {
  if (!isHost) return;
  const g = S.game; if (!g || g.scored || g.sub === 'reveal') return; g.scored = true;
  const delta = {}, rows = [];
  const name = pid => { const p = playerById(pid); return p ? `${p.emoji} ${p.name}` : 'لاعب'; };
  Object.entries(H.secret.counts || {}).sort((a, b) => b[1] - a[1]).forEach(([pid, c]) =>
    rows.push({ label: name(pid), detail: `${c} صوت`, pts: 0, count: c }));
  if (H.secret.caught) {
    Object.entries(H.votes).forEach(([pid, v]) => { if (v === H.secret.outId) delta[pid] = 3; });
    if (H.secret.rescuePick === H.secret.word) delta[H.secret.outId] = 5;
    g.revealNote = `انكشف ${name(H.secret.outId)}! الكلمة: ${H.secret.word}` +
      (H.secret.rescuePick === H.secret.word ? ' — وخمنها في الإنقاذ وأخذ ٥ نقاط' : ' — وما قدر يخمنها في الإنقاذ');
  } else {
    if (Object.keys(H.votes).length) delta[H.secret.outId] = 5; // بلا أي تصويت لا نقاط هروب مجانية
    g.revealNote = Object.keys(H.votes).length
      ? `ما انكشف! ${name(H.secret.outId)} كان برا السالفة وأخذ ٥ نقاط. الكلمة: ${H.secret.word}`
      : `ما وصلت أصوات هذه الجولة — الكلمة: ${H.secret.word}، واللي برا كان ${name(H.secret.outId)}`;
  }
  Object.entries(delta).forEach(([pid, pts]) => rows.push({ label: name(pid),
    detail: pid === H.secret.outId ? (H.secret.caught ? 'نقاط الإنقاذ' : 'نقاط الهروب') : 'صوّت على اللي برا', pts }));
  const mult = applyScores(delta);
  recordRoundStats(delta);
  if (!H.secret.caught && Object.keys(H.votes).length) pStat(H.secret.outId).escapes++;
  g.sub = 'reveal'; g.reveal = { rows, delta, mult };
  sndWhistle(); pushState();
}
let _nextBusy = false;
function hostNext() {
  const g = S.game; if (!g || g.sub !== 'reveal' || _nextBusy) return;
  if (g.mech === 'letters' && lettersPendingCount(g)) { toast('فيه ' + lettersPendingCount(g) + ' إجابة بانتظار تصحيح المضيف ❓ حسمها أولًا'); return; }
  _nextBusy = true; setTimeout(() => _nextBusy = false, 600);
  if (g.round >= g.rounds) {
    const winner = [...S.players].sort((a, b) => b.score - a.score)[0];
    finalizePlayedRound(winner ? winner.name : '');
    if (H) H.currentRound = null;
    const tRes = recordTournamentGame(g.title);
    clearSnapshot();
    S.phase = tRes === 'done' ? 'tournament-podium' : 'podium';
    S.game = null; confetti(); sndWin(); pushState(); return;
  }
  const needNext = (gameDef(g.id) || {}).min || 1;
  if (activePlayers().length < needNext) {
    toast(`بقي لاعبون أقل من حد «${g.title}» (${needNext}) — رجعنا للوبي`);
    S.phase = 'lobby'; S.game = null; pushState(); return;
  }
  S.game = { id: g.id, mech: g.mech, title: g.title, round: g.round + 1, rounds: g.rounds };
  setupRound(); sndStart();
}
// مؤقت المضيف (مرجع واحد في السجل)
clearTimerRef('host');
timers.host = setInterval(() => {
  if (!isHost || !S) return;
  try { botTick(); } catch (e) { console.error('[majlis] bot', e); }
  try { bestDrawBotTick(); } catch (e) { console.error('[majlis] bestdraw', e); }
  const now = Date.now();
  if (S.phase === 'game' && S.game && S.game.mech === 'hotpotato') hotCheckOutside();
  if (S.phase === 'game' && S.game && S.game.endsAt && now >= S.game.endsAt) {
    const g = S.game;
    if (g.mech === 'letters') {
      if (g.sub === 'draw') {
        g.sub = 'play'; g.startedAt = now;
        g.endsAt = g.cfg && g.cfg.stop ? null : now + (g.dur || 60) * 1000;
        sndStart(); pushState();
      } else if (g.sub === 'play') beginLettersCollect('timeout');
      else if (g.sub === 'collect') judgeLetters();
    } else if (g.mech === 'hotpotato' && g.sub === 'boom') advanceAfterBoom();
    else if (g.mech === 'hotpotato' && g.sub === 'play') explodeHot(g.hot && g.hot.currentId);
    else if (g.sub === 'play') {
      if (g.mech === 'photo') {
        g.photoOrder = g.submitted.filter(id => H.answers[id]);
        if (g.photoOrder.length === 1) { revealRound(); }
        else if (g.photoOrder.length) { g.sub = 'vote'; g.submitted = []; g.dur = 25; g.endsAt = now + 25000;
          g.photos = shuffle(g.photoOrder).map(pid => ({ pid, img: H.answers[pid] })); pushState(); }
        else revealRound();
      } else revealRound();
    } else if (g.mech === 'spotlie' && g.sub === 'write') beginSpotTurns();
    else if (g.sub === 'secret') { g.sub = 'vote'; g.submitted = []; g.dur = 30; g.endsAt = now + 30000; pushState(); }
    else if (g.sub === 'vote') {
      if (g.mech === 'out') outVoteReveal();
      else if (g.mech === 'spotlie') revealSpotTurn();
      else revealRound();
    }
    else if (g.sub === 'rescue') outFinal();
  }
  if (S.phase === 'board' && S.board && S.board.open && !S.board.open.paused && !S.board.open.revealed &&
      S.board.open.endsAt && now >= S.board.open.endsAt) {
    S.board.open.paused = true; S.board.open.remain = 0; S.board.open.timeUp = true; fx('whistle'); pushState();
  }
}, 300);

// ---------- سين جيم ----------
// تصنيفات مناسبة لفلتر «عائلي / صغار»
const KID_CATS = ['animals','kids-cartoons','dishes','saudi-cities','flags','geography','general-culture','science','proverbs','roshn-league','saudi-nt','arabic-lang','saudi-football','saudi-dialect','food-sweets','family-memories'];
// فلاتر موسمية: وسوم تصنيفات مناسبة لكل موسم (دون أسئلة جديدة)
const SEASON_CATS = {
  ramadan: ['islamic','proverbs','dishes','arabic-lang','poetry','history','food-sweets','saudi-dialect','family-memories'],
  eid: ['dishes','proverbs','kids-cartoons','saudi-cities','general-culture','animals','food-sweets','family-memories','saudi-football'],
  summer: ['geography','animals','dishes','saudi-cities','flags','science'],
  winter: ['dishes','proverbs','movies-series','history','general-culture','geography'],
};
const SEASONS = [['all','كل المواسم'],['ramadan','🌙 رمضان'],['eid','🎉 عيد'],['summer','☀️ صيف'],['winter','❄️ شتاء']];
function loadCustomPacks() { const v = cachedParse('mg-custom-packs', []); return Array.isArray(v) ? v : []; }
function saveCustomPacks(packs) { try { localStorage.setItem('mg-custom-packs', JSON.stringify(packs)); } catch (e) {} }
let _customCatsCache = { src: null, val: [] };
function customCats() {
  const packs = loadCustomPacks();
  if (_customCatsCache.src === packs) return _customCatsCache.val;
  const val = packs.map(pk => ({ id: pk.id, title: pk.title, group: 'custom', image: '', icon: 'PenLine', emoji: '✍️', accent: 'violet', custom: true, qs: pk.qs }));
  _customCatsCache = { src: packs, val };
  return val;
}
function allCats() { return [...D.CATEGORIES, ...customCats()]; }
const _catMap = new Map(D.CATEGORIES.map(c => [c.id, c]));
function catById(id) {
  return _catMap.get(id) || customCats().find(c => c.id === id) ||
    (S && S.board && S.board.catMeta && S.board.catMeta[id]) ||
    { id, title: id, emoji: '🏆', image: '' };
}
function openBoardSetup() {
  clearSnapshot();
  finalizePlayedRound(); if (H) H.currentRound = null;
  S.phase = 'board-setup'; S.board = null;
  if (!ui.boardCfg) ui.boardCfg = { teamCount: 2, names: [...TEAM_SUGGEST], cats: ['roshn-league','history','geography','flags','general-culture','dishes'],
    values: [100, 300, 500], timer: 45 };
  pushState();
}
function startBoard() {
  const cfg = ui.boardCfg;
  if (cfg.cats.length !== 6) return toast('اختر ٦ تصنيفات بالضبط');
  const badPack = cfg.cats.map(id => catById(id)).find(c => c.custom && (!c.qs || c.qs.length < 6));
  if (badPack) return toast(`حزمة «${badPack.title}» ناقصة الأسئلة — اختر تصنيفًا ثانيًا`);
  const usedNames = new Set();
  const teams = cfg.names.slice(0, cfg.teamCount).map((n, i) => {
    let name = (n || TEAM_SUGGEST[i]).trim() || TEAM_SUGGEST[i];
    if (usedNames.has(name)) name = name + ' ' + (i + 1);
    usedNames.add(name);
    return { name, emoji: TEAM_EMOJI[i], score: 0, doubleUsed: false, banUsed: false, doubleArmed: false, bot: i > 0 && botPlayers().length > 0 }; // مع الكمبيوتر: فريقك الأول وبقية الفرق كمبيوتر
  });
  cfg.values = [...cfg.values].map(v => Math.max(10, Math.min(1000, Number(v) || 100))).sort((a, b) => a - b);
  H.boardCells = {};
  const cells = [];
  const catMeta = {};
  finalizePlayedRound();
  beginPlayedRound('لوحة الأسئلة', cfg.cats.map(id => catById(id).title), [...cfg.cats]);
  const excluded = new Set(excludedQuestionIds());
  const seen = lastSeenMap();
  const renewedCats = [];
  cfg.cats.forEach(catId => {
    const cat = catById(catId);
    catMeta[catId] = { id: catId, title: cat.title, emoji: cat.emoji, image: cat.image || '' };
    statCat(catId, cat.title);
    let items;
    if (cat.custom) {
      // حزمة خاصة: ٦ أسئلة مرتبة 100،100،300،300،500،500 — لا بديل عنها، فإن لُعبت قبلًا جُدّدت
      items = [...cat.qs].sort((a, b) => a.value - b.value)
        .map(q => ({ q: q.q, a: q.a, img: 0, qid: boardQid(catId, q.q) }));
      if (items.some(it => excluded.has(it.qid))) renewedCats.push(cat.title);
    } else {
      const bank = D.BOARD_Q[catId];
      // لكل مستوى (سهل/متوسط/تحدي): استهلك غير الملعوب أولًا، ثم أعد تدوير الأقدم
      const tierIdx = [[0,1,2,3],[4,5,6,7],[8,9,10,11]].map(idxs => {
        const fresh = shuffle(idxs.filter(i => !excluded.has(boardQid(catId, bank[i].q))));
        const picked = fresh.slice(0, 2);
        if (picked.length < 2) {
          const recycled = idxs.filter(i => !picked.includes(i))
            .sort((a, b) => (seen[boardQid(catId, bank[a].q)] || 0) - (seen[boardQid(catId, bank[b].q)] || 0));
          picked.push(...recycled.slice(0, 2 - picked.length));
          if (!renewedCats.includes(cat.title)) renewedCats.push(cat.title);
        }
        return picked;
      });
      items = tierIdx.flat().map(i => ({ ...bank[i], qid: boardQid(catId, bank[i].q) }));
    }
    items.forEach((item, ri) => {
      const key = catId + ':' + ri;
      H.boardCells[key] = item;
      cells.push({ cat: catId, row: ri, value: cfg.values[Math.floor(ri / 2)], used: false, winner: null });
    });
  });
  syncExcluded();
  statGame('board', 'لوحة الأسئلة');
  resetBuzzer(true);
  H.snapshot = null; H.boardOpen = null;
  S.phase = 'board';
  S.board = { id: uid(), ledger: [], teams, cats: cfg.cats, catMeta, values: cfg.values, timer: cfg.timer, cells, turn: 0, open: null,
    bannedTeam: null, canUndo: false, secretCount: 0 };
  sndStart(); pushState();
  if (renewedCats.length)
    toast(renewedCats.map(t => `تم تجديد أسئلة ${t} بعد استنفاد الجولات السابقة`).join(' · '));
}
function boardAction(type, from, data) {
  const b = S.board; if (!b) return;
  if (type === 'board-answer') {
    if (!b.open || b.open.revealed || b.open.timeUp || b.open.paused) return; // الإيقاف يوقف الإجابات أيضًا
    if (b.open.endsAt && Date.now() > b.open.endsAt + 1500) return; // لا إجابة بعد انتهاء الوقت
    if (!playerById(from)) return;
    H.boardOpen = H.boardOpen || { answers: {} };
    H.boardOpen.answers[from] = data.text;
    b.secretCount = Object.keys(H.boardOpen.answers).length;
    return pushState();
  }
  if (!isAnyHostId(from)) return; // أدوات اللوحة للمضيفين الخمسة، يحسمها الأساسي
  if (type === 'open-cell') {
    const cell = b.cells.find(c => c.cat === data.cat && c.row === data.row);
    if (!cell || cell.used || b.open) return;
    const item = H.boardCells[data.cat + ':' + data.row];
    const cat = catById(data.cat); resetBuzzer();
    registerQuestion(item.qid || boardQid(data.cat, item.q));
    H.boardOpen = { answers: {}, answer: item.a, cell };
    b.open = { openId: uid(), cat: data.cat, row: data.row, value: cell.value, q: item.q,
      img: item.img ? cat.image : null, catTitle: cat.title, catEmoji: cat.emoji,
      endsAt: Date.now() + b.timer * 1000, dur: b.timer, paused: false, remain: b.timer,
      revealed: false, answer: null, secretList: null, timeUp: false };
    b.secretCount = 0;
    sndStart(); return pushState();
  }
  if (type === 'toggle-timer' && b.open && !b.open.revealed) {
    if (b.open.paused) { if (!b.open.remain) { toast('انتهى وقت السؤال ⏰'); return; } b.open.paused = false; b.open.timeUp = false; b.open.endsAt = Date.now() + b.open.remain * 1000; }
    else { b.open.paused = true; b.open.remain = Math.max(0, Math.round((b.open.endsAt - Date.now()) / 1000)); }
    return pushState();
  }
  if (type === 'reveal-answer' && b.open) {
    b.open.revealed = true; b.open.paused = true;
    b.open.answer = H.boardOpen.answer;
    b.open.secretList = Object.entries(H.boardOpen.answers).map(([pid, text]) => {
      const p = playerById(pid); return { name: p ? `${p.emoji} ${p.name}` : 'لاعب', text }; });
    return pushState();
  }
  if (type === 'award' && b.open) {
    const teamIdx = data.team; // رقم الفريق أو -1 لا أحد
    if (!b.open.revealed) return; // لا إسناد قبل كشف الإجابة
    if (!(teamIdx === -1 || (Number.isInteger(teamIdx) && b.teams[teamIdx]))) return;
    const awardEntryId = 'board:' + (b.id || '') + ':' + (b.open.openId || (b.open.cat + ':' + b.open.row));
    if (ensureBoardLedger(b).some(e => e.id === awardEntryId)) return; // نفس الخانة لا تُحسب مرتين
    H.snapshot = JSON.stringify({ cat: b.open.cat, row: b.open.row, team: teamIdx, turn: b.turn, bannedTeam: b.bannedTeam, pts: 0, entryId: awardEntryId });
    const cell = H.boardOpen.cell;
    cell.used = true;
    let fxKind = null;
    if (teamIdx >= 0) {
      if (b.bannedTeam === teamIdx) { toast('هذا الفريق محروم من هذه الخانة 🚫'); fx('ban'); H.snapshot = null; cell.used = false; return; }
      const team = b.teams[teamIdx];
      let pts = b.open.value;
      const ts = tStat(team.name); ts.correct++;
      if (b.open.value >= Math.max(...b.values)) { ts.cell500++; fxKind = 'big500'; }
      if (teamIdx !== b.turn) { ts.steals++; if (!fxKind) fxKind = 'steal'; }
      if (team.doubleArmed) { pts *= 2; team.doubleArmed = false; team.doubleUsed = true; ts.doubles++; }
      upsertLedgerEntry(ensureBoardLedger(b),
        { id: awardEntryId, kind: 'board-award', delta: { [teamIdx]: pts }, at: Date.now() });
      rebuildScoresFromLedger();
      const snapObj = JSON.parse(H.snapshot); snapObj.pts = pts; snapObj.doubleUsed = team.doubleUsed; snapObj.wasDouble = pts === b.open.value * 2; H.snapshot = JSON.stringify(snapObj);
      cell.winner = teamIdx;
    } else cell.winner = 'x';
    if (fxKind) fx(fxKind);
    b.bannedTeam = null;
    b.open = null; b.secretCount = 0; H.boardOpen = null;
    b.turn = (b.turn + 1) % b.teams.length;
    b.canUndo = true;
    if (b.cells.every(c => c.used)) return endBoard();
    if (!fxKind) sndEnd();
    return pushState();
  }
  if (type === 'adjust') {
    if (!b.teams[data.team] || !Number.isFinite(data.delta)) return;
    const adj = Math.max(-1000, Math.min(1000, data.delta));
    upsertLedgerEntry(ensureBoardLedger(b),
      { id: 'board-adjust:' + (b.id || '') + ':' + uid(), kind: 'board-adjust', delta: { [data.team]: adj }, at: Date.now() });
    rebuildScoresFromLedger(); return pushState();
  }
  if (type === 'arm-double') {
    if (b.open && b.open.revealed) return; // لا مضاعفة بعد رؤية الإجابة
    const t = b.teams[data.team]; if (!t || t.doubleUsed) return;
    t.doubleArmed = !t.doubleArmed; return pushState();
  }
  if (type === 'arm-ban') {
    if (b.open && b.open.revealed) return;
    const t = b.teams[data.team]; if (!t || t.banUsed) return;
    if (b.bannedTeam != null) { toast('فيه فريق محروم أصلًا من الخانة الجاية 🚫'); return; }
    t.banUsed = true; b.bannedTeam = data.team; tStat(t.name).bans++; fx('ban'); return pushState();
  }
  if (type === 'undo' && H.snapshot) {
    if (b.open) return; // لا تراجع وسط سؤال مفتوح
    // تراجع دقيق عن آخر إسناد فقط: لا يمس تعديلات لاحقة ولا سؤالًا مفتوحًا حاليًا
    const snap = JSON.parse(H.snapshot);
    if (snap.teams) { // لقطة قديمة من نسخة سابقة
      b.teams = snap.teams; b.cells = snap.cells; b.turn = snap.turn; b.bannedTeam = snap.bannedTeam;
    } else {
      const cell = b.cells.find(c => c.cat === snap.cat && c.row === snap.row);
      if (cell) { cell.used = false; cell.winner = null; }
      if (snap.entryId && Array.isArray(b.ledger))
        b.ledger = b.ledger.filter(e => e.id !== snap.entryId); // التراجع يزيل قيد الإسناد نفسه
      if (snap.team >= 0 && b.teams[snap.team]) {
        if (snap.wasDouble || (snap.pts && snap.pts > (b.values ? Math.max(...b.values) : 500))) { b.teams[snap.team].doubleUsed = false; b.teams[snap.team].doubleArmed = true; }
      }
      b.turn = snap.turn; if (!b.open) b.bannedTeam = snap.bannedTeam;
    }
    b.canUndo = false; H.snapshot = null;
    return pushState();
  }
  if (type === 'end-board') return endBoard();
}
function endBoard() {
  const winner = S.board && S.board.teams.length
    ? [...S.board.teams].sort((a, b) => b.score - a.score)[0] : null;
  finalizePlayedRound(winner ? winner.name : '');
  if (H) H.currentRound = null;
  clearSnapshot();
  S.phase = 'board-podium';
  confetti(); sndWin(); pushState();
}

// ---------- مولّد الألعاب ----------
function generateGame() {
  const unused = D.GEN_TEMPLATES.map((t, i) => i).filter(i => !H.genUsed.includes(i));
  if (!unused.length) return toast('خلصت قوالب التوليد في هذه الغرفة');
  const ti = unused[Math.floor(Math.random() * unused.length)];
  H.genUsed.push(ti);
  const t = D.GEN_TEMPLATES[ti];
  const flavor = D.GEN_FLAVOR[Math.floor(Math.random() * D.GEN_FLAVOR.length)];
  const gen = { id: 'gen-' + uid(), mech: t.mech, title: `${t.name} ${flavor}`, icon: '✨', cat: t.cat,
    filter: ((D.GAMES.find(g => g.id === t.mech) || {}).filter || ['majlis']).slice(), desc: 'لعبة مولّدة تلقائيًا لهذا المجلس', generated: true,
    brief: `لو سؤال واحد: ${t.name}؟ العبوا بنفس فكرة اللعبة الأصلية بأسئلة جديدة`,
    example: 'مثال: أول جولة تجريبية تكشف الفكرة بسرعة', points: 'حسب طريقة اللعب', players: '٢+ لاعبين',
    time: 30, min: 2, prompts: t.prompts, saved: false };
  S.generated = S.generated.filter(g => g.saved);
  S.generated.push(gen);
  S.selected = gen.id;
  pushState();
  ui.briefFor = gen.id; renderSheet();
}

// ---------- العرض ----------
function myPlayer() { return S ? playerById(me.id) : null; }
// ---------- v49: شريط سفلي، بحث ألعاب، تركيز، ثيم موسمي ----------
// ثيم موسمي بتاريخ الرياض: رمضان/العيد بالتقويم الهجري، والشتاء بالميلادي.
function seasonalTheme(date) {
  const d = date instanceof Date ? date : new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic', { timeZone: 'Asia/Riyadh', month: 'numeric', day: 'numeric' }).formatToParts(d);
    const hm = Number((parts.find(p => p.type === 'month') || {}).value);
    const hd = Number((parts.find(p => p.type === 'day') || {}).value);
    if ((hm === 10 && hd >= 1 && hd <= 3) || (hm === 12 && hd >= 10 && hd <= 13))
      return { id: 'eid', icon: '🎉', label: 'ثيم العيد' };
    if (hm === 9) return { id: 'ramadan', icon: '🌙', label: 'ثيم رمضان' };
    const gm = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Riyadh', month: 'numeric' }).format(d));
    if (gm === 12 || gm === 1 || gm === 2) return { id: 'winter', icon: '❄️', label: 'ثيم الشتاء' };
  } catch (e) {}
  return null;
}
function seasonInfo() { return ui.seasonOff ? null : seasonalTheme(); }
function applySeasonal() {
  const s = seasonInfo();
  if (s) document.body.dataset.season = s.id; else delete document.body.dataset.season;
  return s;
}
function seasonBadgeHtml() {
  const s = seasonInfo();
  return s ? `<span class="season-badge" data-season-badge="${s.id}">${s.icon} ${s.label}</span>` : '';
}
// آخر لعبة لُعبت على هذا الجهاز: تُثبّت أول الشبكة عند غياب بحث/فلتر
function lastGameId() { return lsGet('mg-last-game') || ''; }
function saveLastGame(id) {
  if (!id || isSpectator()) return;
  try { if (lsGet('mg-last-game') !== id) localStorage.setItem('mg-last-game', id); } catch (e) {}
}
const gameSearchNorm = s => norm(s).replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ـ/g, '');
// تصنيفات الألعاب: كل لعبة لها تصنيف أساسي واحد فقط (filter بمفتاح واحد)،
// ومجموع عدّادات التصنيفات = عدد ألعاب الكتالوج بالضبط.
// أسماء الرقائق قصيرة حتى تسع شبكة متساوية بسطرين على الجوال (v53)؛
// الاسم الكامل للتصنيف باقٍ في cat ببيانات كل لعبة.
// أيقونات التصنيف صور عبدالله (v58) بدل الإيموجي، والإيموجي بديل عند فشل التحميل
const GAME_CATS = [['all', 'الكل', '⭐', 'cat-all'], ['words', 'كلمات', '✍️', 'cat-words'],
  ['art', 'رسم', '🎨', 'cat-draw'], ['quiz', 'أسئلة', '🏆', 'cat-questions'],
  ['bluff', 'خداع', '🕵️', 'cat-deception'], ['speed', 'سرعة', '⏱️', 'cat-speed'],
  ['majlis', 'مجلس', '🤝', 'cat-majlis']];
const gameCatKeys = () => GAME_CATS.map(([k]) => k);
let _catChipsCache = null;
function gameCatChips() {
  if (!_catChipsCache) _catChipsCache = GAME_CATS.map(([k, t, em, ic]) => [k, t,
    k === 'all' ? D.GAMES.length : D.GAMES.filter(g => (g.filter || []).includes(k)).length, em, ic]);
  return _catChipsCache;
}
const _gameSearchText = new Map();
function gameSearchText(g) {
  const k = g.id + '|' + (g.title || '');
  if (!_gameSearchText.has(k)) _gameSearchText.set(k, gameSearchNorm(g.title + ' ' + (g.desc || '') + ' ' + (g.cat || '')));
  return _gameSearchText.get(k);
}
const catChipHtml = (k, t, n, sel, attr, fn, em, ic) =>
  `<button class="filter-btn cat-chip ${sel ? 'sel' : ''}" ${attr}="${k}" aria-pressed="${!!sel}" onclick="MG.${fn}('${k}')"><img class="cat-chip-img" src="icons/${ic}.webp?v=83" alt="" width="192" height="192" decoding="async" onerror="this.outerHTML='<span class=\'cat-chip-em\' aria-hidden=\'true\'>${em}</span>'"><span>${t}</span> <span class="filter-count num">(${n})</span></button>`;
// قائمة الألعاب المعروضة: فلتر تصنيف + بحث فوري + تثبيت آخر لعبة
function shownGames() {
  const all = [...D.GAMES, ...((S && S.generated) || [])];
  const f = gameCatKeys().includes(ui.filter) ? ui.filter : 'all', q = gameSearchNorm(ui.gameSearch);
  let list = all.filter(g => (f === 'all' ? true : (g.filter || []).includes(f))
    && (!q || q.split(' ').every(w => gameSearchText(g).includes(w))));
  if (!q && f === 'all') {
    const last = lastGameId(), i = list.findIndex(g => g.id === last);
    if (i > 0) list = [list[i], ...list.slice(0, i), ...list.slice(i + 1)];
  }
  return list;
}
// شريط تنقل سفلي كالتطبيقات: داخل الغرفة فقط، ويختفي أثناء الجولة النشطة
// واللوحة وإعدادها حتى لا يعيق أزرار اللعب، ولا يظهر على التلفزيون أبدًا.
function navHtml() {
  if (!S || isSpectator() || ui.tv || ui.screen === 'home') return '';
  if (!['lobby', 'podium', 'board-podium', 'tournament-podium'].includes(S.phase)) return '';
  const tab = (id, icon, label) => {
    const ic = `<img class="app-nav-img" src="icons/tab-${id === 'react' ? 'reactions' : id}.webp?v=83" alt="" width="192" height="192" decoding="async" onerror="this.outerHTML='<span class=\'app-nav-ic\'>${icon}</span>'">`;
    const on = S.phase === 'lobby' ? ui.navTab === id
      : id === 'react' ? !!ui.reactOpen
      : id === 'more' ? !!ui.moreOpen
      : ui.navTab === id && !ui.moreOpen && !ui.reactOpen;
    return `<button type="button" class="app-nav-btn ${on ? 'sel' : ''}" data-nav-tab="${id}" onclick="MG.navGo('${id}')" aria-label="${label}" aria-current="${on ? 'true' : 'false'}"><span class="app-nav-icwrap" aria-hidden="true">${ic}</span><span>${label}</span></button>`;
  };
  return `<nav class="app-nav" data-app-nav aria-label="تنقل المجلس">${tab('lobby', '🏠', 'اللوبي')}${tab('games', '🎮', 'الألعاب')}${tab('standings', '🏆', 'الترتيب')}${tab('react', '😂', 'تفاعلات')}${tab('more', '☰', 'المزيد')}</nav>`;
}
// تبديل شاشة فوري: إظهار/إخفاء أقسام جاهزة في DOM وتبديل حالة التبويب فقط —
// لا تمرير، لا إعادة رسم، لا scroll-spy. الحالة (بحث/اختيار/جولات) محفوظة كما هي.
function applyNavDom() {
  document.body.dataset.navScreen = (S && S.phase === 'lobby' && !ui.tv && !isSpectator()) ? ui.navTab : '';
  document.querySelectorAll('[data-screen]').forEach(el => { el.hidden = el.dataset.screen !== ui.navTab; });
  document.querySelectorAll('[data-nav-tab]').forEach(b => {
    const on = (S && S.phase === 'lobby') ? ui.navTab === b.dataset.navTab
      : b.dataset.navTab === 'react' ? !!ui.reactOpen
      : b.dataset.navTab === 'more' ? !!ui.moreOpen
      : ui.navTab === b.dataset.navTab && !ui.moreOpen && !ui.reactOpen;
    b.classList.toggle('sel', !!on);
    b.setAttribute('aria-current', on ? 'true' : 'false');
  });
  const moreBtn = document.querySelector('.more-btn');
  if (moreBtn) {
    const on = !!ui.moreOpen || (S && S.phase === 'lobby' && ui.navTab === 'more');
    moreBtn.classList.toggle('on', on);
    moreBtn.setAttribute('aria-expanded', String(on));
  }
}
function reactScreenHtml() {
  return `<div class="card react-screen-card">
    <h2 class="screen-title">😂 تفاعلات</h2>
    <p class="muted center small">اضغط تفاعلًا ويطير عند كل المجلس وشاشة التلفزيون باسمك</p>
    <div class="react-screen-grid" role="group" aria-label="اختر تفاعلًا">${['😂','🔥','👏','😱','❤️','🎉'].map(e =>
      `<button type="button" class="react-screen-btn" onclick="MG.react('${e}')" aria-label="إرسال تفاعل ${e}">${e}</button>`).join('')}</div>
  </div>`;
}
function headerHtml() {
  if (!S) return '';
  const conn = `<span class="chip conn-chip ${connShown && !(ui.hostOnline === false && !isHost) ? 'conn-ok' : 'conn-alert'}" role="status"><span class="dot ${connShown ? '' : 'off'}"></span><span class="conn-text">${connShown ? (ui.hostOnline === false && !isHost ? 'المضيف غير متصل' : 'متصل') : 'إعادة اتصال'}</span></span>`;
  const codeVisible = isSpectator() || ui.tv || ui.codeShownFor === S.code;
  const codeBtn = codeVisible
    ? `<button type="button" class="chip code-chip num" onclick="MG.openRoomCode()" title="كود الغرفة — اضغط لفتح بطاقة الدعوة" aria-label="كود الغرفة ${esc(S.code)}، افتح بطاقة الدعوة">${esc(S.code)}${metaIcon('copy')}</button>`
    : `<button type="button" class="chip code-chip code-chip-masked" onclick="MG.openRoomCode()" title="إظهار كود الغرفة" aria-label="كود الغرفة مخفي، اضغط للإظهار"><span aria-hidden="true">••••</span><span class="code-eye" aria-hidden="true">👁️</span></button>`;
  if (isSpectator()) return `<div class="header tv display-header"><div class="header-in">
    <span class="header-start"><img class="app-icon sm" width="36" height="36" src="icons/icon-192.png?v=83" alt="" aria-hidden="true" decoding="async">${codeBtn}</span>
    <span class="header-mid">${conn}<span class="chip display-chip">شاشة عرض فقط</span></span>
    <span class="header-end">${presenceBarHtml()}<button class="tool-btn fullscreen-btn" onclick="MG.fullscreen()">ملء الشاشة</button></span>
  </div></div>`;
  return `<div class="header ${ui.tv ? 'tv' : ''}"><div class="header-in">
    <span class="header-start"><img class="app-icon sm" width="36" height="36" src="icons/icon-192.png?v=83" alt="" aria-hidden="true" decoding="async">${codeBtn}</span>
    <span class="header-mid header-status">${conn}${presenceBarHtml()}</span>
    <span class="header-end">
      ${amAnyHost() ? `<button class="tool-btn games-btn ${S.phase === 'lobby' ? 'on' : ''}" onclick="MG.goToLobby()" title="العودة لاختيار الألعاب دون تفكيك الغرفة أو فقدان الجولة">الألعاب</button>` : ''}
      <button class="icon-btn more-btn ${(ui.moreOpen || (S.phase === 'lobby' && ui.navTab === 'more')) ? 'on' : ''}" onclick="MG.toggleMore()" title="المزيد" aria-label="قائمة المزيد" aria-expanded="${!!ui.moreOpen || (S.phase === 'lobby' && ui.navTab === 'more')}">⋯</button>
    </span>
  </div>${ui.moreOpen && S.phase !== 'lobby' ? moreMenuHtml() : ''}</div>`;
}
function moreMenuHtml(inScreen) {
  const p = myPlayer();
  const chev = '<span class="more-chev" aria-hidden="true">‹</span>';
  const row = (fn, icon, label, sub, cls) => `<button type="button" class="more-row ${cls || ''}" onclick="${fn}"><span class="more-ic" aria-hidden="true">${icon}</span><span class="more-label">${label}${sub ? `<small>${sub}</small>` : ''}</span><span class="more-trail">${chev}</span></button>`;
  const sw = (fn, icon, label, on, sub) => `<button type="button" class="more-row" onclick="${fn}" aria-pressed="${!!on}" aria-label="${label}: ${on ? 'شغال' : 'مطفي'}"><span class="more-ic" aria-hidden="true">${icon}</span><span class="more-label">${label}${sub ? `<small>${sub}</small>` : ''}</span><span class="more-trail"><span class="more-state">${on ? 'شغال' : 'مطفي'}</span><span class="more-switch ${on ? 'on' : ''}" aria-hidden="true"><span class="more-knob"></span></span></span></button>`;
  const group = (title, inner, cls) => inner ? `<div class="more-group ${cls || ''}"><div class="more-group-title">${title}</div><div class="more-group-body">${inner}</div></div>` : '';
  const inLobby = S.phase === 'lobby';
  const season = seasonalTheme();
  const selAvatar = AVATARS.find(a => a.id === me.avatar);

  const roomRows =
    sw('MG.toggleTv()', '📺', 'وضع التلفزيون', ui.tv, 'شاشة المجلس / العرض')
    + (amAnyHost() && S.phase === 'game' && S.game && S.game.sub === 'reveal' ? row('MG.next()', '⏭️', 'الجولة التالية') : '')
    + (amAnyHost() && S.phase === 'board' ? row("MG.boardAct('undo')", '↩️', 'تراجع عن آخر خانة') + row("MG.boardAct('end-board')", '⏹️', 'إنهاء اللوحة') : '')
    + (isHost && S.buzzer && S.buzzer.enabled ? row('MG.reopenBuzzer()', '🔔', 'إعادة فتح الجرس') : '')
    + (amAnyHost() ? row('MG.resyncRoom()', '🔄', 'إعادة مزامنة الغرفة') : '')
    + (isHost && inLobby ? row('MG.resetScores()', '♻️', 'إعادة ضبط النقاط', 'تصفير نقاط الكل') : '');

  const lookRows =
    sw('MG.toggleMute()', ui.muted ? '🔇' : '🔊', 'الصوت', !ui.muted)
    + (inLobby ? sw('MG.toggleFocus()', '🎯', 'وضع التركيز', ui.focusMode) : '')
    + sw('MG.toggleSeasonal()', season ? season.icon : '🍂', 'الثيم الموسمي', !ui.seasonOff, season ? season.label : 'يظهر بمواسمه')
    + `<div class="more-theme"><div class="more-theme-seg" role="group" aria-label="مظهر المجلس">${[['majlis', 'ليلة المجلس'], ['oled', 'أسود التلفزيون'], ['derby', 'ديربي ملكي']].map(([t, label]) =>
      `<button type="button" class="more-theme-btn ${ui.theme === t ? 'sel' : ''}" onclick="MG.setTheme('${t}')" aria-pressed="${ui.theme === t}">${ui.theme === t ? '✓ ' : ''}${label}</button>`).join('')}</div></div>`;

  const resultsRows = (inLobby
    ? row('MG.toggleHistory()', '🏆', 'أفضل النتائج') + row('MG.togglePlayed()', '🕘', 'الجولات السابقة')
    : '')
    + (!isSpectator() ? row('MG.openGallery()', '🖼️', 'معرض آخر الليلة', 'رسمات ونتائج الجلسة') : '');

  const avatarGrid = !isSpectator()
    ? `<div class="avatar-row more-avatars">${AVATARS.map(a => `<button type="button" class="avatar-btn ${me.avatar === a.id ? 'sel' : ''}" onclick="MG.setAvatar('${a.id}')" aria-label="اختيار شخصية ${a.name}" aria-pressed="${me.avatar === a.id}">${avatarImg(a.id)}<span>${a.name}</span></button>`).join('')}<button type="button" class="avatar-btn ${!me.avatar ? 'sel' : ''}" onclick="MG.setAvatar('')" aria-label="استخدام الإيموجي فقط" aria-pressed="${!me.avatar}"><span class="more-emoji-face" aria-hidden="true">${esc(me.emoji)}</span><span>إيموجي</span></button></div>`
    : '';

  const accountRows = authUser
    ? `<div class="more-row more-info"><span class="more-ic" aria-hidden="true">${authAvatar() ? `<img class="auth-avatar" src="${esc(authAvatar())}" alt="" decoding="async" loading="lazy">` : esc(me.emoji)}</span><span class="more-label">${esc(authDisplayName())}<small>${cloudStatusText()}</small></span></div>`
      + row('MG.syncNow()', '☁️', 'مزامنة حسابي الآن')
      + row('MG.signOut()', '🚪', 'تسجيل الخروج', 'يبقى لعبك كضيف')
    : row('MG.openAuth()', '👤', 'تسجيل الدخول', 'لحفظ جولاتك وحزمك');

  const profile = p ? `<div class="more-profile">${playerAvatarHtml(p, 'more-profile-avatar')}<div class="more-profile-text"><div class="more-profile-name">${esc(p.name)}</div><div class="more-profile-sub"><span class="num">${fmtPts(p.score)}</span> نقطة${isHost ? ' · مضيف أساسي 👑' : (amAnyHost() ? ' · مضيف مساعد 🛡️' : '')}${S.tournament ? ` · بطولة: لعبة <span class="num">${Math.min(S.tournament.played.length + 1, S.tournament.total)}</span> من <span class="num">${S.tournament.total}</span>` : ''}</div></div></div>` : '';

  return `<div class="more-menu ${inScreen ? 'more-screen-menu' : ''}" role="menu">
    ${profile}
    ${group('الغرفة', roomRows)}
    ${amAnyHost() ? group('لاعبو الكمبيوتر 🤖', botControlsHtml() + botPlayers().map(b =>
      row(`MG.removeBot('${b.id}')`, '🤖', 'حذف ' + esc(b.name), 'ينسحب بأمان حتى وسط الجولة')).join('')) : ''}
    ${group('الصوت والمظهر', lookRows)}
    ${group('النتائج والسجل', resultsRows)}
    ${group('شخصيتي' + (selAvatar ? ` — ${selAvatar.name}` : ' — إيموجي'), avatarGrid)}
    ${group('حسابي', accountRows)}
    ${!isSpectator() ? group('مساعدة', row('MG.openReport()', '🛟', 'بلّغ عن مشكلة', 'بدون أي أسرار')) : ''}
    <div class="more-group more-danger-group"><div class="more-group-body">${row('MG.leave()', '🚪', 'مغادرة الغرفة', '', 'danger')}</div></div>
  </div>`;
}
let lastTimerKnown = null; // آخر رقم معروف: تأخر tick/مزامنة لا يعرض --
function timerHtml(endsAt, dur, paused, remain) {
  // المؤقت رقم فقط داخل span معزول: لا شريط تقدم ولا حركة width تضغط GPU كل ثانية
  let initial;
  if (paused) initial = Math.max(0, Math.round(remain || 0));
  else if (endsAt) initial = Math.max(0, Math.ceil((endsAt - (Date.now() + clockOffset)) / 1000));
  else initial = lastTimerKnown != null ? lastTimerKnown : (dur || 0);
  if (dur) initial = Math.min(initial, dur);
  lastTimerKnown = initial;
  return `<span class="timer num" id="timer-num" data-ends="${endsAt || 0}" data-paused="${paused ? 1 : 0}" data-remain="${remain || 0}">${initial}</span>`;
}
function countupTimerHtml(startedAt) {
  const initial = startedAt ? Math.max(0, Math.floor((Date.now() + clockOffset - startedAt) / 1000)) : 0;
  return `<span class="timer num" id="timer-num" data-countup="${startedAt || 0}">${initial}</span>`;
}
let lastTickKey = '';
clearTimerRef('timer');
timers.timer = setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  const el = document.getElementById('timer-num'); if (!el) return;
  let remain;
  if (Number(el.dataset.countup) > 0) {
    remain = Math.max(0, Math.floor((Date.now() + clockOffset - Number(el.dataset.countup)) / 1000));
    if (el.textContent !== String(remain)) el.textContent = String(remain);
    return;
  }
  if (el.dataset.paused === '1') remain = Number(el.dataset.remain);
  else if (Number(el.dataset.ends) > 0) remain = Math.max(0, Math.ceil((Number(el.dataset.ends) - (Date.now() + clockOffset)) / 1000));
  else remain = lastTimerKnown != null ? lastTimerKnown : 0; // مهلة مزامنة هادئة: آخر رقم معروف
  lastTimerKnown = remain;
  // تحديث نص الرقم فقط عند تغيّره فعليًا؛ لا إعادة رسم شاشة ولا لمس عقدة الإدخال
  const remainText = String(remain);
  if (el.textContent !== remainText) el.textContent = remainText;
  if (el.dataset.paused !== '1' && Number(el.dataset.ends) > 0) {
    const key = el.dataset.ends + ':' + remain;
    if (remain >= 1 && remain <= 5 && key !== lastTickKey) { lastTickKey = key; sndTick(); }
    if (remain === 0 && key !== lastTickKey) { lastTickKey = key; sndWhistle(); }
  }
  const low = remain <= 5;
  if (el.classList.contains('low') !== low) el.classList.toggle('low', low);
  const bar = document.querySelector('[data-timer-bar-fill]');
  if (bar) {
    const dur = Number(bar.dataset.dur) || 0;
    const pct = dur ? Math.max(0, Math.min(100, remain / dur * 100)) : 0;
    bar.style.width = pct + '%';
    bar.classList.toggle('low', low);
  }
}, 250);
function timerBarHtml(g) {
  const remain = g.endsAt ? Math.max(0, Math.ceil((g.endsAt - (Date.now() + clockOffset)) / 1000)) : (g.dur || 0);
  const pct = g.dur ? Math.max(0, Math.min(100, remain / g.dur * 100)) : 0;
  return `<div class="draw-timer-bar" role="progressbar" aria-label="الوقت المتبقي" aria-valuenow="${remain}" aria-valuemax="${g.dur || 0}"><span data-timer-bar-fill data-dur="${g.dur || 0}" style="width:${pct}%"></span></div>`;
}
function leaderboardHtml() {
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  return `<div class="lb">${sorted.map((p, i) => {
    const prev = S.prevRanks[p.id];
    const arrow = prev ? (prev > i + 1 ? '<span class="up">⬆️</span>' : prev < i + 1 ? '<span class="down">⬇️</span>' : '<span class="muted">➖</span>') : '';
    const inn = playerInSite(p);
    return `<div class="lb-row ${i === 0 ? 'first' : ''} ${inn ? '' : 'out-player'}" data-lb-row="${p.id}"><span class="rank num">${i + 1}</span>
      ${playerAvatarHtml(p,'lb-avatar')}<span class="nm">${esc(p.name)}${teamBadgeHtml(p.id)}${botBadge(p)}${p.id === me.id ? ' (أنت)' : ''} <span class="badge out-badge" data-out-badge="${p.id}" ${inn ? 'hidden' : ''}>برا الموقع</span></span>
      ${arrow}<b class="num player-score">${fmtPts(p.score)}</b></div>`;
  }).join('')}</div>`;
}
// تفصيل نقاط كل لعبة عند الطلب: أرقام المضيف المبثوثة كما هي، لا حساب عند الضيف.
function scoreDetailHtml() {
  const rows = Array.isArray(S.scoreBreakdown) ? S.scoreBreakdown : [];
  const btn = `<div class="center" style="margin-top:12px"><button class="btn ghost sm" onclick="MG.toggleScoreDetail()">تفصيل نقاط كل لعبة ${ui.showScoreDetail ? '▲' : '▼'}</button></div>`;
  if (!ui.showScoreDetail) return btn;
  if (!rows.length) return btn + '<p class="muted center small">لسا ما انحسبت نقاط أي لعبة في هذه الغرفة.</p>';
  const players = [...S.players].sort((a, b) => b.score - a.score);
  return btn + `<div class="card score-detail" data-score-detail>
    <h3 style="margin-top:0">تفصيل النقاط حسب اللعبة</h3>
    <div class="score-detail-scroll"><table class="score-detail-table">
      <thead><tr><th>اللعبة</th>${players.map(p => `<th>${p.emoji} ${esc(p.name)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><th>${esc(r.title)}${r.rounds ? ` <span class="muted small">(<span class="num">${r.rounds}</span> جولة)</span>` : ''}</th>
        ${players.map(p => `<td><b class="num">${fmtPts((r.scores || {})[p.id] || 0)}</b></td>`).join('')}</tr>`).join('')}
      <tr class="score-detail-total"><th>المجموع الكلي</th>${players.map(p => `<td><b class="num player-score">${fmtPts(p.score)}</b></td>`).join('')}</tr>
      </tbody></table></div>
    <p class="muted small" style="margin-bottom:0">المضيف يحسب كل لعبة في سجلها ويرسل المجاميع للكل — و«سين جيم» نقاط فرق خارج البطولة والمجموع الفردي.</p>
  </div>`;
}
function whatsappSummary(title, lines) {
  return `🎲 *${title}*\n` + lines.join('\n') + `\n\nالعبوا معنا: ${inviteLink()} (كود الغرفة ${S.code})`;
}
// استبدال HTML مع إبقاء عقدة الحقل المركّز نفسها (نصه وتركيزه ومؤشره وكيبورده):
// إنشاء عقدة جديدة عند كل تحديث حالة يُغلق كيبورد iOS ويقفز بالصفحة للأعلى.
function setHtmlKeepFocus(container, html) {
  const ae = document.activeElement;
  const keepField = (ae && container.contains(ae) && ae.id && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && !ae.closest('.answer-bar') && !ae.closest('.letters-form') && !ae.closest('.spot-form')) ? ae : null; // نموذج الفئات يُحفظ كاملًا في setAppHtml
  const sel = keepField ? { start: keepField.selectionStart, end: keepField.selectionEnd } : null;
  container.innerHTML = html;
  if (!keepField) return;
  const byId = document.getElementById(keepField.id);
  const fresh = (byId && container.contains(byId)) ? byId : null;
  if (!fresh || fresh.tagName !== keepField.tagName) return;
  // حدّث خصائص العرض فقط؛ القيمة والنص المحلي يبقيان كما كتبهما المستخدم
  if (fresh.type && keepField.type !== fresh.type) { try { keepField.type = fresh.type; } catch (e) {} } // زر العين يبدّل password/text على العقدة نفسها
  keepField.placeholder = fresh.placeholder || keepField.placeholder;
  keepField.className = fresh.className;
  keepField.disabled = fresh.disabled;
  fresh.replaceWith(keepField);
  if (document.activeElement !== keepField) keepField.focus({ preventScroll: true });
  try { if (sel && sel.start != null) keepField.setSelectionRange(sel.start, sel.end); } catch (e) {}
}
function setAppHtml(html) {
  const app = $('#app');
  // إعادة استخدام عقدة QR ولوحة الرسم: توليد QR ورسم كل الخطوط عند كل تحديث حالة ثقيل
  const oldQr = document.getElementById('qr');
  const oldCanvas = document.getElementById('draw-canvas');
  const oldViewCanvas = document.getElementById('draw-view-canvas');
  // عقدة AnswerInputBar نفسها تبقى عبر تحديثات المؤقت/الحضور/Realtime (نص وتركيز وحالة إرسال)
  const focusedBarId = focusedAnswerField() ? focusedAnswerField().id : null;
  const oldBars = new Map();
  app.querySelectorAll('.answer-bar[data-answer-field]').forEach(b =>
    oldBars.set(b.dataset.answerField + '|' + b.dataset.answerCtx, b));
  const oldLettersForm = app.querySelector('.letters-form[data-letters-ctx]');
  const focusedLetterId = focusedAnswerField() && String(focusedAnswerField().id).startsWith('letter-in-')
    ? focusedAnswerField().id : null;
  const oldSpotForm = app.querySelector('.spot-form[data-spot-ctx]');
  const focusedSpotId = focusedAnswerField() && String(focusedAnswerField().id).startsWith('spot-in-')
    ? focusedAnswerField().id : null;
  // إعادة استخدام عقد الصور المحمّلة نفسها بمفتاح ثابت (تصنيف/أيقونة) حتى لا تومض أو تُعاد عند الفلترة وتحديثات الحالة.
  // المفتاح يشمل كلاس الحجم: هيرو الرئيسية (app-icon lg) وشعار الهيدر (app-icon sm)
  // بنفس src، وبمفتاح src وحده كانت عقدة الهيرو الكبيرة تنتقل للهيدر بحجمها الكبير.
  const keep = new Map();
  app.querySelectorAll('img[data-cat-id], img.app-icon').forEach(im => {
    const k = im.dataset.catId ? 'cat:' + im.dataset.catId : 'icon:' + im.getAttribute('src') + '|' + im.className;
    if (im.complete && im.naturalWidth > 0 && !keep.has(k)) keep.set(k, im);
  });
  setHtmlKeepFocus(app, html);
  const newQr = document.getElementById('qr');
  if (oldQr && newQr && oldQr !== newQr && oldQr.dataset.qrKey) newQr.replaceWith(oldQr);
  const newCanvas = document.getElementById('draw-canvas');
  if (oldCanvas && newCanvas && oldCanvas !== newCanvas) newCanvas.replaceWith(oldCanvas);
  const newViewCanvas = document.getElementById('draw-view-canvas');
  if (oldViewCanvas && newViewCanvas && oldViewCanvas !== newViewCanvas) newViewCanvas.replaceWith(oldViewCanvas);
  app.querySelectorAll('.answer-bar[data-answer-field]').forEach(b => {
    const old = oldBars.get(b.dataset.answerField + '|' + b.dataset.answerCtx);
    if (old && old !== b) {
      const freshIn = b.querySelector('input'), oldIn = old.querySelector('input');
      const freshBtn = b.querySelector('.answer-send'), oldBtn = old.querySelector('.answer-send');
      if (freshIn && oldIn) oldIn.placeholder = freshIn.placeholder;
      if (freshBtn && oldBtn) oldBtn.textContent = freshBtn.textContent;
      b.replaceWith(old);
      if (oldIn && focusedBarId === oldIn.id && document.activeElement !== oldIn)
        oldIn.focus({ preventScroll: true });
    }
  });
  const newLettersForm = app.querySelector('.letters-form[data-letters-ctx]');
  if (oldLettersForm && newLettersForm && oldLettersForm !== newLettersForm &&
      oldLettersForm.dataset.lettersCtx === newLettersForm.dataset.lettersCtx) {
    newLettersForm.replaceWith(oldLettersForm); // عقد الحقول نفسها: نص وتركيز وكيبورد بلا اهتزاز
    if (focusedLetterId) {
      const inp = document.getElementById(focusedLetterId);
      if (inp && document.activeElement !== inp) inp.focus({ preventScroll: true });
    }
  }
  const newSpotForm = app.querySelector('.spot-form[data-spot-ctx]');
  if (oldSpotForm && newSpotForm && oldSpotForm !== newSpotForm &&
      oldSpotForm.dataset.spotCtx === newSpotForm.dataset.spotCtx) {
    newSpotForm.replaceWith(oldSpotForm); // حقول الجمل الثلاث نفسها: نص وتركيز واختيار فبركة بلا اهتزاز
    if (focusedSpotId) {
      const inp = document.getElementById(focusedSpotId);
      if (inp && document.activeElement !== inp) inp.focus({ preventScroll: true });
    }
  }
  if (keep.size) app.querySelectorAll('img[data-cat-id], img.app-icon').forEach(im => {
    const k = im.dataset.catId ? 'cat:' + im.dataset.catId : 'icon:' + im.getAttribute('src') + '|' + im.className;
    const old = keep.get(k);
    if (old && old !== im && old.getAttribute('src') === im.getAttribute('src')) {
      // العقدة المعاد استخدامها تأخذ كلاس وأبعاد موضعها الجديد دائمًا،
      // حتى لا تحمل حجم موضعها السابق (هيرو/هيدر) إلى الموضع الجديد.
      old.className = im.className;
      ['width', 'height'].forEach(a => {
        if (im.hasAttribute(a)) old.setAttribute(a, im.getAttribute(a)); else old.removeAttribute(a);
      });
      im.replaceWith(old); keep.delete(k);
    }
  });
}
// ---------- ErrorBoundary: خطأ عرض واحد لا يسقط الواجهة ولا يفقد الغرفة/النقاط ----------
let renderError = null, renderingNow = false, renderQueued = false, lastGlobalErrAt = 0, lastAppHtml = '';
function renderErrorHtml() {
  return `<div class="wrap">${alertSlotHtml()}<div class="card center error-card" role="alert">
    <div style="font-size:2.6rem">🛟</div>
    <h2>صار خطأ بالعرض</h2>
    <p class="muted">الغرفة ونقاطكم محفوظة — جرّب إعادة تحميل الواجهة، وإن تكرر ارجع للوبي.</p>
    <div class="grid2" style="margin-top:16px">
      <button class="btn big" onclick="MG.retryRender()">🔄 إعادة تحميل الواجهة</button>
      <button class="btn ghost big" onclick="MG.errorBackLobby()">${isHost && S ? '🎲 الرجوع للوبي' : '🎲 محاولة الرجوع للعرض'}</button>
    </div>
    <button class="btn ghost" style="margin-top:12px" onclick="location.reload()">إعادة تحميل الصفحة كاملة</button>
  </div></div>`;
}
function showRenderError(err, where) {
  console.error('[majlis] خطأ عرض في', where, err);
  renderError = { where, at: Date.now(), message: String((err && err.message) || err || '') };
  const app = $('#app');
  try { if (app) app.innerHTML = renderErrorHtml(); } catch (e) { console.error('[majlis] تعذر عرض بطاقة الحماية', e); }
  const root = $('#sheet-root'); if (root) root.innerHTML = ''; // لا طبقة حاجزة للمس بعد الخطأ
}
function render() {
  // أثناء كتابة الإجابة: المؤقت يحدّث عدّاده مباشرة، وتحديثات Realtime غير
  // البنيوية تُؤجّل لوقفة كتابة قصيرة أو مغادرة الحقل — لا إعادة رسم ولا قفز.
  if (typingAnswerNow() && lastRenderSig && renderSig() === lastRenderSig) {
    clearTimeout(deferredRenderTimer);
    deferredRenderTimer = setTimeout(() => { deferredRenderTimer = null; render(); }, 700);
    return;
  }
  clearTimeout(deferredRenderTimer); deferredRenderTimer = null;
  if (renderingNow) { renderQueued = true; return; } // دمج طلبات الرسم المتداخلة بدل تكديسها
  renderingNow = true;
  try { renderInner(); lastRenderSig = renderSig(); if (renderError && renderError.where === 'render') renderError = null; }
  catch (e) { showRenderError(e, 'render'); }
  finally {
    renderingNow = false;
    if (renderQueued) { renderQueued = false; render(); }
  }
}
window.addEventListener('error', e => {
  if (!e || isAbortErr(e.error) || /ResizeObserver loop/.test(e.message || '')) return;
  console.error('[majlis] خطأ عام', e.error || e.message);
  const app = $('#app');
  if (!app || !app.children.length) { showRenderError(e.error || e.message, 'window'); return; }
  const now = Date.now();
  if (now - lastGlobalErrAt > 10000) { lastGlobalErrAt = now; notice('صار خطأ بسيط وتم تجاوزه — اللعب مستمر 🎲'); }
});
window.addEventListener('unhandledrejection', e => {
  if (isAbortErr(e && e.reason)) { if (e.preventDefault) e.preventDefault(); return; }
  console.error('[majlis] وعد مرفوض غير معالج', e && e.reason);
  const app = $('#app');
  if (!app || !app.children.length) showRenderError(e && e.reason, 'promise');
});
function renderInner() {
  const app = $('#app');
  const hadFocusedAnswer = !!focusedAnswerField(); // لا قفز تمرير إن كان المستخدم يكتب قبل الانتقال
  const screenKey = (ui.screen === 'home' || !S) ? 'home' : (S.phase + '|' + (isSpectator() ? 'tv' : 'player'));
  if (lastScreenKey && screenKey !== lastScreenKey) {
    // تبديل شاشة رئيسي: ألغِ طلبات الشاشة السابقة القابلة للإلغاء (سحابة)
    resetScreenAbort();
    if (cloudSyncing) abortCloud();
  }
  lastScreenKey = screenKey;
  document.body.dataset.theme = (ui.screen === 'home' || !S) ? '' : ui.theme;
  document.body.dataset.navScreen = (S && S.phase === 'lobby' && !ui.tv && !isSpectator()) ? ui.navTab : ''; // الثيم داخل الغرفة فقط، الرئيسية كما هي
  applySeasonal();
  if (ui.screen === 'home' || !S) { ui.reactOpen = false; document.body.classList.remove('draw-lock', 'play-screen');
    const h = homeHtml();
    if (h !== lastAppHtml) { lastAppHtml = h; setAppHtml(h); }
    lastViewKey = 'home'; syncWakeLock(); return; }
  if (S.phase === 'game' && S.game) saveLastGame(S.game.id);
  if (S.phase === 'board' || S.phase === 'board-setup') saveLastGame('board');
  let body = '';
  if (S.phase === 'lobby') body = lobbyHtml();
  else if (S.phase === 'game') body = gameHtml();
  else if (S.phase === 'board-setup') body = boardSetupHtml();
  else if (S.phase === 'board') body = boardHtml();
  else if (S.phase === 'podium') body = podiumHtml(false);
  else if (S.phase === 'board-podium') body = podiumHtml(true);
  else if (S.phase === 'tournament-podium') body = tournamentPodiumHtml();
  const drawPlay = S.phase === 'game' && S.game && S.game.mech === 'draw' && S.game.sub !== 'reveal' && !ui.tv && !isSpectator();
  const lettersPlay = S.phase === 'game' && S.game && S.game.mech === 'letters' && S.game.sub !== 'reveal' && !ui.tv && !isSpectator();
  const stagePlay = drawPlay || lettersPlay;
  document.body.classList.toggle('draw-lock', !!stagePlay);
  // أداء شاشة اللعب: إلغاء الظلال/البلور الثقيل أثناء الألعاب واللوحة فقط
  document.body.classList.toggle('play-screen', S.phase === 'game' || S.phase === 'board');
  syncHotPending();
  const wrapHtml = `<div class="wrap ${ui.tv ? 'tv stage' : 'remote'} ${isSpectator() ? 'display-stage' : ''} ${S.phase === 'lobby' ? 'lobby-wrap' : ''}">${alertSlotHtml()}${reactionBarHtml()}${body}</div>`;
  // v69/v70: أثناء جولة الرسم لا يُرسم أي شيء آخر إطلاقًا — الشاشة المستقلة فقط
  const fullHtml = stagePlay ? body : headerHtml() + wrapHtml + bottomBarHtml() + navHtml();
  // نفس HTML = لا لمس DOM (لا تخطيط/صور/تركيز)؛ afterRender يعالج نسخة الرسمة فقط
  if (fullHtml !== lastAppHtml) { lastAppHtml = fullHtml; setAppHtml(fullHtml); }
  if (S.phase === 'podium') { saveSessionHistory(false); checkPodiumAchievements(false); }
  checkRevealFx();
  if (S.phase === 'board-podium') saveSessionHistory(true);
  syncWakeLock();
  afterRender();
  // إعادة التمرير للأعلى عند فتح لوحة الأسئلة أو العودة إليها (بدء/استئناف/رجوع من سؤال/فتح سؤال)
  const viewKey = S.phase + ':' + (S.phase === 'board' && S.board && S.board.open ? 'open' : 'grid');
  const enteredBoard = S.phase === 'board' && lastViewKey !== viewKey &&
    (!lastViewKey.startsWith('board:') || lastViewKey !== viewKey);
  if (enteredBoard && !hadFocusedAnswer && !focusedAnswerField()) requestAnimationFrame(() => { if (!focusedAnswerField()) window.scrollTo({ top: 0, behavior: 'instant' }); });
  // تبديل شاشة رئيسي (لوبي/لعبة/تتويج) يبدأ من الأعلى — لا لوبي من منتصفه
  if (lastPhaseKey && lastPhaseKey !== S.phase && !hadFocusedAnswer && !focusedAnswerField())
    requestAnimationFrame(() => { if (!focusedAnswerField()) window.scrollTo({ top: 0, behavior: 'instant' }); });
  lastPhaseKey = S.phase;
  lastViewKey = viewKey;
}

function canScanQr() { return !!(window.BarcodeDetector && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
function extractRoomCode(text) {
  const t = String(text || '').trim();
  const m = t.match(/[?&]room=([A-Za-z0-9]{4})(?![A-Za-z0-9])/)
    || t.match(/^(?:كود(?: الغرفة)?\s*[:：]?\s*)?([A-Za-z0-9]{4})$/)
    || t.match(/(?:كود(?: الغرفة)?|code)\s*[:：]\s*([A-Za-z0-9]{4})(?![A-Za-z0-9])/i);
  return m ? m[1].toUpperCase() : '';
}
function homeGamesHtml() {
  const f = ui.homeFilter || 'all';
  const shown = D.GAMES.filter(g => f === 'all' ? true : (g.filter || []).includes(f));
  return shown.map(g => `<button type="button" class="home-game-mini" onclick="MG.previewHomeGame('${g.id}')"
      aria-label="نبذة لعبة ${esc(g.title)}">
    <span class="ic" aria-hidden="true">${gameIconHtml(g)}</span>
    <span class="t">${esc(g.title)}</span>
    <span class="m">${metaIcon('users')} ${esc(g.players)}</span>
  </button>`).join('');
}
function identitySheetHtml() {
  return `<div class="sheet-back" onclick="if(event.target===this)MG.closeIdentity()">
   <div class="sheet identity-sheet" role="dialog" aria-modal="true" aria-label="اختيار شخصيتك">${alertSlotHtml()}
    <div class="sheet-head"><h2>شخصيتك في المجلس 🎭</h2>
      <button type="button" class="sheet-close" onclick="MG.closeIdentity()" aria-label="إغلاق">✕</button></div>
    <p class="muted small sheet-sub">اختر شخصية أو إيموجي — ينحفظ اختيارك على جهازك، وتقدر تغيّره أي وقت.</p>
    <div class="avatar-row">${AVATARS.map(a => `<button type="button" class="avatar-btn ${me.avatar === a.id ? 'sel' : ''}" onclick="MG.setAvatar('${a.id}')" aria-label="اختيار شخصية ${a.name}" aria-pressed="${me.avatar === a.id}">${avatarImg(a.id)}<span>${a.name}</span></button>`).join('')}
    <button type="button" class="avatar-btn ${!me.avatar ? 'sel' : ''}" onclick="MG.setAvatar('')" aria-label="استخدام الإيموجي فقط" aria-pressed="${!me.avatar}"><span class="more-emoji-face" aria-hidden="true">${esc(me.emoji)}</span><span>إيموجي</span></button></div>
    <div class="lbl">أو اختر&nbsp;إيموجي</div>
    <div class="emoji-row" id="emoji-grid">${EMOJIS.map(e => `<button type="button" class="emoji-btn ${me.emoji === e ? 'sel' : ''}" onclick="MG.setEmoji('${e}')" aria-label="اختيار إيموجي ${e}" aria-pressed="${me.emoji === e}">${e}</button>`).join('')}</div>
   </div></div>`;
}
function homePreviewSheetHtml() {
  const g = gameDef(ui.homePreview); if (!g) return '';
  return `<div class="sheet-back" onclick="if(event.target===this)MG.closeHomePreview()">
   <div class="sheet home-preview-sheet" role="dialog" aria-modal="true" aria-label="نبذة لعبة ${esc(g.title)}">${alertSlotHtml()}
    <div class="sheet-head"><span></span>
      <button type="button" class="sheet-close" onclick="MG.closeHomePreview()" aria-label="إغلاق">✕</button></div>
    <div class="center"><div>${gameIconHtml(g, 'game-ic-big')}</div>
    <h2>${esc(g.title)}</h2>
    <span class="badge">${esc(g.cat)}</span></div>
    <p class="prompt" style="font-size:1.2rem">${esc(g.brief)}</p>
    <div class="badges3" style="justify-content:center">
      <span class="chip">${metaIcon('clock')} <span class="num">${g.time}</span> ثانية</span>
      <span class="chip">النقاط: ${esc(g.points)}</span>
      <span class="chip">${metaIcon('users')} ${esc(g.players)}</span>
    </div>
    <div class="example">${esc(g.example)}</div>
    <p class="muted center small">اختيار اللعبة وبدؤها يكون داخل الغرفة 🎲</p>
    <button class="btn big" onclick="MG.closeHomePreview()">تمام</button>
   </div></div>`;
}
function homeHtml() {
  if (isSpectator()) return `<div class="wrap tv display-stage display-home">${alertSlotHtml()}
    <div class="hero"><img class="app-icon lg" src="icons/icon-192.png?v=83" alt="أيقونة ألعاب المجلس الجماعية" decoding="async" fetchpriority="high">
      <h1>شاشة التلفزيون</h1>
      <p class="muted">شاشة عرض فقط — ما تنحسب كلاعب ولا تحتاج اسمًا أو إيموجي</p></div>
    ${ui.joinError ? `<div class="card center" style="border-color:var(--red)">${esc(ui.joinError)}</div>` : ''}
    <div class="card center">
      <div class="waiting"><span class="dot"></span> ${ui.waiting ? 'جارٍ الاتصال بالغرفة' : 'بانتظار انضمام بقية المجلس...'} <span class="num">${esc(ui.code.toUpperCase())}</span></div>
      <div class="row" style="justify-content:center;margin-top:18px">
        <button class="btn big blue" onclick="MG.fullscreen()">ملء الشاشة</button>
        <button class="btn big ghost" onclick="MG.leaveDisplay()">الخروج من شاشة العرض</button>
      </div>
    </div></div>`;
  const homeFilters = gameCatChips();
  const myAvatar = AVATARS.find(a => a.id === me.avatar);
  const sv = savedRoom(), bak = hostBackup();
  return `<div class="wrap home-wrap home-simple">${alertSlotHtml()}
    <div class="home-hero-compact">
      <img class="app-icon home-hero-icon" src="icons/icon-192.png?v=83" alt="أيقونة ألعاب المجلس الجماعية" decoding="async" fetchpriority="high">
      <div class="home-hero-text">
        <h1>ألعاب المجلس الجماعية</h1>
        <p class="hero-sub">${D.GAMES.length} لعبة جماعية · بدون تسجيل ${seasonBadgeHtml()}</p>
      </div>
    </div>
    ${ui.waiting ? `<div class="card center home-alert"><div class="waiting"><span class="dot"></span> جارٍ الاتصال بالغرفة <span class="num">${esc(ui.code.toUpperCase())}</span>...</div></div>` : ''}
    ${ui.joinError ? `<div class="card center home-alert" style="border-color:var(--red)">${esc(ui.joinError)}</div>` : ''}
    <section class="card home-entry" aria-label="الدخول للعب">
      <div class="home-id-row">
        <div class="home-id-col">
          <span class="lbl" id="home-id-lbl">شخصيتك</span>
          <button type="button" class="home-id-btn" onclick="MG.openIdentity()" aria-haspopup="dialog" aria-labelledby="home-id-lbl">
            ${playerAvatarHtml(me, 'home-id-avatar')}
            <span class="home-id-name">${esc(myAvatar ? myAvatar.name : 'إيموجي')}</span>
            <span class="home-change">غيّر</span>
          </button>
        </div>
        <div class="home-name-col">
          <label class="lbl" for="name-in">اسمك المستعار</label>
          <input class="field" id="name-in" maxlength="16" placeholder="مثال: عبدالله" value="${esc(me.name)}" oninput="MG.setName(this.value)">
        </div>
      </div>
      <button class="btn big create-btn home-create" onclick="MG.create()">أنشئ غرفة جديدة 🎲</button>
      <div class="bot-level-home" role="group" aria-label="صعوبة الكمبيوتر">
        <span class="bot-level-home-lbl">🤖 صعوبة الكمبيوتر</span>
        <div class="seg bot-level-seg bot-level-home-seg">${[['easy','😊 سهل'],['medium','😐 وسط'],['hard','🔥 صعب']].map(([k,t]) =>
          `<button type="button" class="${ui.botLevel === k ? 'sel' : ''}" aria-pressed="${ui.botLevel === k}" onclick="MG.setHomeBotLevel('${k}')">${t}</button>`).join('')}</div>
      </div>
      <button class="btn big bot-room-btn" onclick="MG.createBots()">🤖 العب ضد الكمبيوتر</button>
      <p class="muted small center bot-room-note">لحالك؟ يدخل معك ٣ لاعبين كمبيوتر فورًا بمستوى ${ui.botLevel === 'easy' ? 'سهل 😊' : ui.botLevel === 'hard' ? 'صعب 🔥' : 'وسط 😐'} — وتقدر تغيّره من اللوبي وتدعو أهلك لنفس الغرفة بعدين</p>
      <div class="home-join">
        <label class="home-join-lbl" for="code-in">عندك كود غرفة؟ انضم به</label>
        <div class="join-row home-join-row">
          <input class="field num code-field" id="code-in" maxlength="4" autocomplete="off" autocapitalize="characters" enterkeyhint="go"
            placeholder="AZZM" value="${esc(ui.code.toUpperCase())}" oninput="MG.setCode(this.value)">
          <button class="btn blue join-btn" onclick="MG.join()">دخول</button>
          <button class="btn ghost sm home-paste" onclick="MG.pasteCode()">لصق الكود</button>
          ${canScanQr() ? '<button class="btn ghost sm home-scan" onclick="MG.scanQr()" aria-label="مسح QR بالكاميرا">مسح QR</button>' : ''}
        </div>
      </div>
    </section>
    <section class="card home-how" aria-label="طريقة اللعب">
      <h2>طريقة اللعب</h2>
      <ol class="home-steps">
        <li><span class="home-step-num num">١</span><span class="home-step-ic" aria-hidden="true">👑</span>
          <p><b>المضيف ينشئ غرفة</b> ويشارك الكود أو رابط الدعوة مع العائلة</p></li>
        <li><span class="home-step-num num">٢</span><span class="home-step-ic" aria-hidden="true">📱</span>
          <p><b>الكل يدخل من جواله</b> باسمه وشخصيته — بدون تسجيل</p></li>
        <li><span class="home-step-num num">٣</span><span class="home-step-ic" aria-hidden="true">🎲</span>
          <p><b>اختاروا لعبة والعبوا</b> — والنقاط تُحسب تلقائيًا</p></li>
      </ol>
    </section>
    <nav class="home-secondary" aria-label="خيارات إضافية">
      ${sv && !sv.host ? `<button class="home-sec-row amber" onclick="MG.rejoinSaved()"><span aria-hidden="true">↩️</span> ارجع لغرفتك <span class="num">${esc(sv.code)}</span> بنفس اسمك ونقاطك</button>` : ''}
      ${bak && bak.code ? `<button class="home-sec-row violet" onclick="MG.restoreHost()"><span aria-hidden="true">👑</span> استعد غرفتك كمضيف <span class="num">${esc(bak.code)}</span></button>` : ''}
      <div class="home-sec-grid">
        <button class="home-sec-btn" onclick="MG.joinDisplay()"><span aria-hidden="true">📺</span> شاشة تلفزيون<small>عرض بدون لاعب</small></button>
        <button class="home-sec-btn" onclick="MG.toggleHomeDaily()" aria-expanded="${!!ui.homeDailyOpen}"><span aria-hidden="true">📅</span> تحدي اليوم<small>وإنجازاتي ${ui.homeDailyOpen ? '▲' : '▼'}</small></button>
        <button class="home-sec-btn" onclick="MG.toggleHistory()" aria-expanded="${!!ui.showHistory}"><span aria-hidden="true">🏆</span> أفضل النتائج<small>${ui.showHistory ? 'إخفاء ▲' : 'عرض ▼'}</small></button>
        <button class="home-sec-btn" onclick="MG.togglePlayed()" aria-expanded="${!!ui.showPlayed}"><span aria-hidden="true">🕘</span> الجولات السابقة<small>${ui.showPlayed ? 'إخفاء ▲' : 'عرض ▼'}</small></button>
      </div>
      ${authBarHtml()}
    </nav>
    ${ui.homeDailyOpen ? dailyChallengeHtml() + achievementsHtml() : ''}
    ${ui.showHistory ? historyHtml() : ''}
    ${ui.showPlayed ? playedRoundsHtml() : ''}
    <section class="home-games" aria-label="معاينة الألعاب">
      <button type="button" class="home-games-toggle" onclick="MG.toggleHomeGames()" aria-expanded="${!!ui.homeGamesOpen}">
        <span>🎮 شوف الألعاب الـ${D.GAMES.length}</span>
        <span class="muted small">اختيار اللعبة داخل الغرفة</span>
        <span class="home-games-chev" aria-hidden="true">${ui.homeGamesOpen ? '▲' : '▼'}</span>
      </button>
      ${ui.homeGamesOpen ? `<div class="home-games-body">
        <div class="filters home-filters" role="group" aria-label="تصنيفات الألعاب">${homeFilters.map(([k, t, n, em, ic]) => catChipHtml(k, t, n, (ui.homeFilter || 'all') === k, 'data-home-filter', 'setHomeFilter', em, ic)).join('')}</div>
        <div class="home-games-mini" data-home-games>${homeGamesHtml()}</div>
      </div>` : ''}
    </section>
  </div>`;
}
function qrVisible() { return ui.showQr != null ? !!ui.showQr : (isSpectator() || !!ui.tv); }
function lobbyHtml() {
  const ready = activePlayers().length;
  const filters = gameCatChips();
  const shown = shownGames();
  const codeVisible = isSpectator() || ui.tv || ui.codeShownFor === S.code;
  const roomCard = !codeVisible ? `
  <div class="card room-card room-card-collapsed" id="room-card">
    <div class="room-strip">
      <span class="room-strip-label"><span aria-hidden="true">🔒</span> كود الغرفة <span class="room-dots" aria-hidden="true">••••</span></span>
      <span class="room-strip-actions">
        <button class="btn sm blue room-strip-btn" onclick="MG.toggleRoomCode(true)" aria-expanded="false">👁️ إظهار</button>
        <button class="btn sm ghost room-strip-btn" onclick="MG.copyInvite()">نسخ الدعوة</button>
      </span>
    </div>
    <div class="waiting room-strip-waiting"><span class="dot"></span> بانتظار انضمام بقية المجلس...</div>
  </div>` : `
  <div class="card room-card" id="room-card">
    <div class="room-info">
      <div class="room-code-head"><span class="muted">كود الغرفة</span>${isSpectator() || ui.tv ? '' : '<button class="btn sm ghost room-hide-btn" onclick="MG.toggleRoomCode(false)" aria-expanded="true">🙈 إخفاء</button>'}</div>
      <div class="bigcode num" dir="ltr" aria-label="كود الغرفة ${esc(S.code)}">${esc(S.code)}</div>
      ${isSpectator() ? '<div class="room-actions room-actions-single"><button class="btn blue" onclick="MG.fullscreen()">ملء الشاشة</button></div>' : `<div class="room-actions">
        <button class="btn sm blue room-btn" onclick="MG.copyInvite()"><span class="room-btn-main">نسخ رابط الدعوة</span></button>
        <button class="btn sm ghost room-btn" onclick="MG.toggleQr()" aria-expanded="${qrVisible()}"><span class="room-btn-main">${qrVisible() ? 'إخفاء QR' : 'إظهار QR'}</span></button>
        <button class="btn sm violet room-btn" onclick="MG.openTv()"><span class="room-btn-main">شاشة التلفزيون</span><span class="room-btn-sub">عرض فقط · بدون لاعب</span></button>
        <button class="btn sm ghost room-btn" onclick="MG.copyTv()"><span class="room-btn-main">نسخ رابط التلفزيون</span></button>
      </div>`}
      <p class="muted small" data-display-count ${(S.displayCount || 0) ? '' : 'hidden'}>شاشات عرض متصلة: <span class="num">${S.displayCount || 0}</span> (لا تُحسب ضمن اللاعبين)</p>
      <div class="waiting"><span class="dot"></span> بانتظار انضمام بقية المجلس...</div>
    </div>
    ${qrVisible() ? `<div class="room-qr">
      <div class="qr" id="qr" aria-label="رمز QR للانضمام"></div>
      <div class="muted small center">امسح الرمز للانضمام مباشرة</div>
    </div>` : ''}
  </div>`;
  return lobbyRestHtml(ready, filters, shown, roomCard);
}
function botControlsHtml() {
  const bots = botPlayers();
  const lv = S.botLevel || 'medium';
  const levels = [['easy','😊 سهل'],['medium','😐 وسط'],['hard','🔥 صعب']];
  const lvTxt = lv === 'easy' ? 'سهل 😊' : lv === 'hard' ? 'صعب 🔥' : 'وسط 😐';
  if (!amAnyHost() && !bots.length) return '';
  return `<div class="bot-controls" data-bot-controls>
    <div class="bot-controls-head"><b>🤖 لاعبو الكمبيوتر</b><span class="badge bot-level-badge">الصعوبة: ${lvTxt}</span><span class="badge amber"><span class="num">${bots.length}</span> من <span class="num">7</span></span></div>
    ${amAnyHost() ? `<div class="bot-controls-row">
      <button type="button" class="tool-btn bot-add" onclick="MG.addBot()" ${bots.length >= 7 ? 'disabled' : ''}>➕ أضف كمبيوتر</button>
      <div class="seg bot-level-seg" role="group" aria-label="صعوبة الكمبيوتر">${levels.map(([k,t]) =>
        `<button type="button" class="${lv === k ? 'sel' : ''}" aria-pressed="${lv === k}" onclick="MG.setBotLevel('${k}')">${t}</button>`).join('')}</div>
    </div>
    <p class="muted small bot-controls-note">الصعوبة تغيّر سرعة إجابتهم ودقتها — والبشر يقدرون ينضمون لنفس الغرفة ويكمل الكمبيوتر العدد.</p>`
    : `<p class="muted small bot-controls-note">يلعب معكم كمبيوتر بمستوى ${lvTxt}</p>`}
  </div>`;
}
function lobbyRestHtml(ready, filters, shown, roomCard) {
  const focus = !!ui.focusMode;
  const { inside, outside } = presenceGroups();
  const connTxt = connShown ? (ui.hostOnline === false && !isHost ? 'المضيف غير متصل' : 'متصل') : 'إعادة اتصال';
  const screens = !ui.tv && !isSpectator(); // التلفزيون عرض واحد، واللاعبون شاشات منفصلة
  const scr = id => screens ? `<div class="lobby-screen" data-screen="${id}" ${ui.navTab === id ? '' : 'hidden'}>` : '';
  return `${scr('lobby')}${roomCard || ''}
  <section class="card majlis-card" id="sec-majlis" aria-label="المجلس الآن">
    <div class="majlis-head">
      <h2>المجلس الآن <span class="badge amber"><span class="num" data-player-count>${S.players.length}</span> لاعب</span>${ready !== S.players.length ? ` <span class="muted small">الجاهزون <span class="num" data-ready-count>${ready}</span></span>` : ''}</h2>
      ${seasonBadgeHtml()}
    </div>
    <div class="majlis-status">
      <span class="majlis-chip" role="status"><span class="dot ${connShown && !(ui.hostOnline === false && !isHost) ? '' : 'off'}"></span>${connTxt}</span>
      <span class="majlis-chip">داخل الموقع <b class="num" data-presence-in>${inside.length}</b> · برا <b class="num" data-presence-out>${outside.length}</b></span>
      <span class="majlis-chip">المضيفون <b class="num">${hostIds().length}</b> من <b class="num">5</b></span>
      <button type="button" class="tool-btn focus-toggle ${focus ? 'armed' : ''}" onclick="MG.toggleFocus()" aria-pressed="${focus}">🎯 وضع التركيز: ${focus ? 'شغال' : 'مطفي'}</button>
      ${amAnyHost() ? '<button class="tool-btn resync-btn" onclick="MG.resyncRoom()">🔄 إعادة مزامنة الغرفة</button>' : ''}
      ${amAnyHost() && S.players.some(p => p.online === false && p.id !== S.hostId)
        ? `<button class="tool-btn" onclick="MG.cleanupAbsent()">تنظيف الغائبين (<span class="num">${S.players.filter(p => p.online === false && p.id !== S.hostId).length}</span>)</button>` : ''}
    </div>
    <div class="players">${S.players.map(p => { const inn = playerInSite(p); return `<div class="player ${inn ? '' : 'out-player'}" data-player-row="${p.id}">
    ${playerAvatarHtml(p,'em player-avatar')}<span class="nm player-name">${esc(p.name)}${p.id === S.hostId ? ' 👑' : (coHostIds().includes(p.id) ? ' <span class="badge cohost-badge">🛡️ مساعد</span>' : '')}${p.id === me.id ? ' (أنت)' : ''} <span class="badge out-badge" data-out-badge="${p.id}" ${inn ? 'hidden' : ''}>برا الموقع</span></span>
    <span class="dot ${inn ? '' : 'off'}" data-player-dot="${p.id}"></span>
    <b class="num player-score">${fmtPts(p.score)}</b>
    ${p.bot && amAnyHost() ? `<button class="tool-btn bot-remove" onclick="MG.removeBot('${p.id}')">حذف الكمبيوتر</button>` : ''}
    ${isHost && !p.bot && p.id !== S.hostId ? (coHostIds().includes(p.id)
      ? `<button class="tool-btn" onclick="MG.toggleCoHost('${p.id}')">إزالة مساعد</button>`
      : (coHostIds().length < 4 ? `<button class="tool-btn" onclick="MG.toggleCoHost('${p.id}')">تعيين مساعد</button>` : '')) : ''}
    ${amAnyHost() && !p.bot && p.id !== S.hostId && p.id !== me.id ? `<button class="tool-btn" onclick="MG.kick('${p.id}')">طرد</button>` : ''}
  </div>`; }).join('')}</div>
    ${botControlsHtml()}
  </section>
  ${teamsCardHtml()}
  ${!focus && ((S.excludedCount != null ? S.excludedCount : (S.excludedQuestionIds || []).length)) ? `<p class="muted small center excluded-note">${metaIcon('ban')} <span class="num">${S.excludedCount != null ? S.excludedCount : S.excludedQuestionIds.length}</span> سؤال من جولات سابقة مستبعد حتى لا يتكرر</p>` : ''}
  ${S.activeRoundSnapshot ? `<div class="card resume-card" role="region" aria-label="جولة غير مكتملة">
    <div class="resume-text">
      <b>فيه جولة غير مكتملة: ${esc(S.activeRoundSnapshot.title || '')}</b>
      <div class="muted small">النقاط والدور واللوحة والمؤقت محفوظة كما هي — الاستئناف لا يصفّر شيئًا</div>
    </div>
    ${isHost ? `<div class="resume-actions">
      <button class="btn resume-main" onclick="MG.resumeRound()">استئناف الجولة الحالية</button>
      <button class="btn ghost" onclick="MG.discardSnapshot()">بدء جولة جديدة</button>
    </div>` : '<p class="muted center resume-wait">المضيف يقدر يستأنف الجولة من هنا — خلكم جاهزين 🎉</p>'}
  </div>` : ''}
  ${screens ? '</div>' : ''}${scr('games')}${ui.tv ? `<div class="card center stage-note"><div>${gameIconHtml(gameDef(S.selected), 'game-ic-big')}</div>
    <h2>${esc((gameDef(S.selected) || {}).title || '')}</h2>
    <p class="muted">شاشة عرض المجلس — المضيف يبدأ من زر البدء، واللاعبون يتحكمون من جوالاتهم 📱</p></div>` : `
  <section id="sec-games" aria-label="الألعاب">
  <div class="games-head">
    <div class="games-title-row"><h2>اختر لعبة</h2>${amAnyHost() ? `<button class="btn violet wheel-btn" data-wheel-btn onclick="MG.spinWheel()">🎡 لعبة عشوائية</button>` : ''}</div>
    ${isHost ? `<div class="rounds-bar" role="group" aria-label="عدد الجولات">
    <span class="rounds-label">عدد الجولات <small>الأخيرة ×٢</small></span>
    <div class="seg rounds-seg" data-rounds>${[3,5,7].map(n => `<button class="${S.rounds === n ? 'sel' : ''}" data-rounds-val="${n}" aria-pressed="${S.rounds === n}" onclick="MG.setRounds(${n})"><span class="num">${n}</span></button>`).join('')}</div>
  </div>` : `<div class="rounds-bar rounds-readonly"><span class="rounds-label">عدد الجولات <small>الأخيرة ×٢</small></span><span class="rounds-value num">${S.rounds}</span></div>`}</div>
  <div class="game-search-row">
    <input class="field game-search" id="game-search" type="search" enterkeyhint="search" autocomplete="off"
      placeholder="🔍 ابحث عن لعبة بالاسم..." aria-label="ابحث عن لعبة بالاسم أو الوصف"
      value="${esc(ui.gameSearch)}" oninput="MG.setGameSearch(this.value)">
    <button type="button" class="btn ghost game-search-clear" data-search-clear onclick="MG.clearGameSearch()" ${ui.gameSearch ? '' : 'hidden'}>مسح ✕</button>
  </div>
  <div class="filters" role="group" aria-label="تصنيفات الألعاب">${filters.map(([k, t, n, em, ic]) => catChipHtml(k, t, n, ui.filter === k, 'data-filter', 'setFilter', em, ic)).join('')}</div>
  <div class="games-tools" role="group" aria-label="أدوات عرض الألعاب">
    <span class="games-tools-label">أدوات</span>
    <button class="filter-btn view-toggle" data-view-toggle onclick="MG.toggleGamesView()" aria-label="تبديل عرض الألعاب">${ui.gamesView === 'list' ? '▦ شبكة 2×2' : '☰ قائمة أفقية'}</button>
    ${isHost ? `<button class="filter-btn generate-btn" onclick="MG.generate()">✨ لعبة جديدة تلقائيًا</button>` : ''}</div>
  <div class="games lobby-games view-${ui.gamesView}" data-games-grid>${gamesGridHtml(shown)}</div>
  ${isHost ? '' : `<p class="muted center host-picks-note">المضيف يختار اللعبة ويبدأ — استعدوا 🎉</p>`}
  ${!ui.briefFor && S.selected === 'letters' ? lettersSettingsHtml('lobby') : ''}
  ${!ui.briefFor && S.selected === 'lettertrap' ? letterTrapSettingsHtml('lobby') : ''}
  ${!ui.briefFor && S.selected === 'spotlie' ? spotLieSettingsHtml('lobby') : ''}
  ${!ui.briefFor && S.selected === 'hotpotato' ? hotPotatoSettingsHtml('lobby') : ''}
  ${!ui.briefFor && S.selected === 'hivemind' ? hiveMindSettingsHtml('lobby') : ''}
  ${!ui.briefFor && S.selected === 'photoguess' ? photoGuessSettingsHtml('lobby') : ''}
  </section>
  `}
  ${screens ? '</div>' : ''}${scr('standings')}
  <section id="sec-standings" aria-label="الترتيب الحالي"><h2>الترتيب الحالي</h2>${teamsBarHtml()}${S.players.some(p => p.score > 0) ? '' : '<p class="muted center small">لسا ما بدأت النقاط — أول لعبة تحرك الترتيب 🏆</p>'}${leaderboardHtml()}${scoreDetailHtml()}</section>
  ${focus ? '<p class="muted center small">🎯 وضع التركيز شغال — البطولة والسجل مخفيان هنا، والترتيب قدامك</p>' : tournamentHtml(false)}
  ${!focus && ui.showHistory ? historyHtml() : ''}
  ${!focus && ui.showPlayed ? playedRoundsHtml() : ''}
  ${screens ? `</div>${scr('react')}${reactScreenHtml()}</div>${scr('more')}<h2 class="screen-title">☰ المزيد</h2>${moreMenuHtml(true)}</div>` : ''}`;
}
// شارة اللمسة الخاصة على كرت واحد فقط: الأكثر لعبًا من سجل الجولات المحلي،
// وإن لا سجل بعد فمقترح للمجلس على لعبة الأغلبية.
function featuredGame() {
  const counts = {};
  loadPlayedRounds().forEach(r => {
    const id = (r.categoryIds || [])[0];
    const g = D.GAMES.find(x => x.id === id) || D.GAMES.find(x => x.title === r.gameMode);
    if (g) counts[g.id] = (counts[g.id] || 0) + 1;
  });
  let best = null;
  Object.entries(counts).forEach(([id, n]) => { if (!best || n > best.n) best = { id, n }; });
  return best ? { id: best.id, label: 'الأكثر لعبًا في جلستك' }
    : { id: 'majority', label: 'مقترح للمجلس' };
}
function gamesGridHtml(shown) {
  if (!shown.length) return `<div class="games-empty" data-games-empty>
    <div class="games-empty-ic" aria-hidden="true">🔍</div>
    <b>ما لقينا لعبة بهالاسم</b>
    <span class="muted small">جرّب كلمة ثانية أو امسح البحث والفلتر</span>
    <button type="button" class="btn ghost" onclick="MG.clearGameSearch()">مسح البحث ✕</button></div>`;
  const feat = featuredGame();
  const lastId = (!ui.gameSearch && ui.filter === 'all') ? lastGameId() : '';
  const list = ui.gamesView === 'list';
  return shown.map(g => `<button class="game-card ${S.selected === g.id ? 'sel' : ''}" data-game-id="${g.id}" onclick="MG.selectGame('${g.id}')">
    <span class="ic">${gameIconHtml(g)}</span>
    <span class="t">${esc(g.title)} ${g.generated ? '<span class="badge violet">مُولّدة</span>' : ''}</span>
    ${g.id === lastId ? '<span class="badge last-badge">↩️ آخر لعبة</span>' : (g.id === feat.id ? `<span class="badge featured-badge">${feat.label}</span>` : '')}
    ${list ? `<span class="d">${esc(g.desc)}</span>` : ''}
    <span class="game-meta"><span class="badge">${metaIcon('users')} ${esc(g.players)}</span><span class="badge blue">${metaIcon('clock')} <span class="num">${g.time}</span> ثانية</span>${list ? `<span class="badge amber">${esc(g.cat)}</span>` : ''}</span></button>`).join('');
}
function bottomBarHtml() {
  if (!S || S.phase !== 'lobby' || !isHost) return '';
  const g = gameDef(S.selected);
  const ready = activePlayers().length;
  const enough = g && ready >= (g.min || 1);
  return `<div class="bottom-bar"><div class="bottom-bar-in">
    <button class="btn big" data-start-btn ${enough ? '' : 'disabled'} onclick="MG.startSelected()">
      ابدأ «${esc(g ? g.title : '')}» — <span class="num" data-ready-count>${ready}</span> جاهز</button>
    ${enough ? '' : `<div class="center small muted bottom-note">تحتاج هذه اللعبة <span class="num">${g ? g.min : ''}</span> لاعبين على الأقل</div>`}
  </div></div>`;
}
function customSheetHtml() {
  const vals = [100,100,300,300,500,500];
  return `<div class="sheet-back" onclick="if(event.target===this)MG.closeCustom()">
   <div class="sheet">${alertSlotHtml()}
    <h2>أضف سؤالك الخاص</h2>
    <p class="muted">حزمة من ٦ أسئلة (قيمتان لكل قيمة) تظهر كتصنيف في لوحة الأسئلة ${authUser ? 'وتُحفظ في حسابك ☁️' : 'وتُحفظ على جهازك (سجّل دخولك لحفظها عبر أجهزتك)'}</p>
    <label class="lbl">اسم التصنيف</label>
    <input class="field" id="custom-title" maxlength="24" placeholder="مثال: أسئلة العائلة">
    ${vals.map((v, i) => `<label class="lbl">سؤال <span class="num">${v}</span> (${i % 2 + 1})</label>
      <input class="field" id="custom-q${i}" placeholder="السؤال">
      <input class="field" id="custom-a${i}" placeholder="الجواب" style="margin-top:6px">`).join('')}
    <div class="grid2 sheet-actions" style="margin-top:18px">
      <button class="btn big" onclick="MG.saveCustom()">حفظ الحزمة</button>
      <button class="btn ghost big" onclick="MG.closeCustom()">إلغاء</button>
    </div>
   </div></div>`;
}
function renderSheet() {
  try { renderSheetInner(); }
  catch (e) {
    console.error('[majlis] خطأ عرض في النافذة', e);
    const root = $('#sheet-root'); if (root) root.innerHTML = ''; // إغلاق آمن: لا حاجز لمس متبقٍّ
    ui.authOpen = false; ui.customOpen = false; ui.briefFor = null;
    ui.identityOpen = false; ui.homePreview = null; ui.galleryOpen = false; ui.reportOpen = false;
    notice('صار خطأ بالنافذة وتم إغلاقها — اللعب مستمر 🎲');
  }
}
function renderSheetInner() {
  const root = $('#sheet-root');
  if (ui.reportOpen) { setHtmlKeepFocus(root, reportSheetHtml()); return; }
  if (ui.galleryOpen) { root.innerHTML = gallerySheetHtml(); paintGalleryCanvases(); return; }
  if (ui.authOpen) { setHtmlKeepFocus(root, authSheetHtml()); return; }
  if (ui.customOpen) { setHtmlKeepFocus(root, customSheetHtml()); return; }
  if (ui.identityOpen) { root.innerHTML = identitySheetHtml(); return; }
  if (ui.homePreview) { root.innerHTML = homePreviewSheetHtml(); return; }
  if (!ui.briefFor) { root.innerHTML = ''; return; }
  const g = gameDef(ui.briefFor); if (!g) { root.innerHTML = ''; return; }
  const ready = activePlayers().length, enough = ready >= (g.min || 1);
  // v68: نافذة الإعدادات ثلاث طبقات — عنوان ثابت أعلى، إعدادات تمرّر
  // بالوسط، وزر بدء ثابت أسفل — فلا يُقصّ العنوان ولا يضيع الزر مهما طالت.
  root.innerHTML = `<div class="sheet-back" onclick="if(event.target===this)MG.closeBrief()">
   <div class="sheet sheet-brief">
    <div class="sheet-brief-head center"><div>${gameIconHtml(g, 'game-ic-big')}</div>
    <h2>${esc(g.title)} ${g.generated ? '<span class="badge violet">مُولّدة</span>' : ''}</h2>
    <span class="badge">${esc(g.cat)}</span></div>
    <div class="sheet-brief-body">${alertSlotHtml()}
    <p class="prompt" style="font-size:1.25rem">${esc(g.brief)}</p>
    <div class="badges3" style="justify-content:center">
      <span class="chip">${metaIcon('clock')} <span class="num">${g.time}</span> ثانية</span>
      <span class="chip">النقاط: ${esc(g.points)}</span>
      <span class="chip">${metaIcon('users')} ${esc(g.players)}</span>
    </div>
    <div class="example">${esc(g.example)}</div>
    ${g.id === 'letters' ? lettersSettingsHtml('brief') : ''}
    ${g.id === 'lettertrap' ? letterTrapSettingsHtml('brief') : ''}
    ${g.id === 'spotlie' ? spotLieSettingsHtml('brief') : ''}
    ${g.id === 'hotpotato' ? hotPotatoSettingsHtml('brief') : ''}
    ${g.id === 'hivemind' ? hiveMindSettingsHtml('brief') : ''}
    ${g.id === 'photoguess' ? photoGuessSettingsHtml('brief') : ''}
    ${g.generated && !g.saved ? `<div class="row" style="margin-top:14px;justify-content:center">
      <button class="btn sm ghost" onclick="MG.regen()">إعادة توليد</button>
      <button class="btn sm ghost" onclick="MG.saveGen()">حفظ في قائمة الغرفة</button></div>` : ''}
    <label class="checkline"><input type="checkbox" ${ui.hideBrief ? 'checked' : ''} onchange="MG.toggleHideBrief(this.checked)">
      لا تظهر النبذة مرة أخرى لهذه الجلسة</label>
    </div>
    <div class="sheet-brief-foot">
    ${enough ? '' : `<p class="muted center small">تحتاج ${g.min} لاعبين على الأقل — الجاهزون الآن ${ready}</p>`}
    <div class="grid2 sheet-actions">
      <button class="btn big" ${enough ? '' : 'disabled'} onclick="MG.startFromBrief()">ابدأ اللعبة</button>
      <button class="btn ghost big" onclick="MG.closeBrief()">تغيير اللعبة</button>
    </div></div>
   </div></div>`;
}
function submittedNote(g) {
  const total = eligibleIds().length;
  return `<p class="muted center" data-submitted-note>${g.mech === 'letters' ? 'خلّص' : 'أجاب'} <span class="num">${g.submitted.length}</span> من <span class="num">${total}</span> — الإجابات مخفية حتى الكشف 🔒</p>`;
}
// ---------- «اسم حيوان جماد»: إعدادات ولعب وتصحيح ----------

// ---------- إعدادات وشاشات «ممنوع الحرف» و«المعلومة الكاذبة» ----------
function roundsSegHtml(where) {
  return ''; // المحدد الوحيد هو شريط «عدد الجولات» فوق شبكة الألعاب في اللوبي — لا تكرار في الإعدادات أو النبذة
}
function letterTrapSettingsHtml(where) {
  const cfg = letterTrapCfg();
  if (!amAnyHost() || ui.tv || isSpectator())
    return `<div class="card letters-settings"><h3>⛔ إعدادات «ممنوع الحرف»</h3>
      <p class="muted">الجولات: <span class="num">${S.rounds}</span> · المدة: <span class="num">${cfg.dur}</span> ثانية ·
      الحرف: ${cfg.mode === 'manual' ? `يدوي «${esc(cfg.letter)}»` : 'قرعة تلقائية تستبعد ظ ذ ث ض غ'}</p>
      <p class="muted small">جملة كاملة سليمة = ٣ نقاط، وإن زلّ لاعب أخذ كل سليم نقطة إضافية واحدة. الفارغة أو القصيرة جدًا بلا نقاط.</p></div>`;
  return `<div class="card letters-settings"><h3>⛔ إعدادات «ممنوع الحرف»</h3>
    ${roundsSegHtml(where)}
    <label class="lbl">الحرف الممنوع</label>
    <div class="seg">
      <button class="${cfg.mode === 'auto' ? 'sel' : ''}" onclick="MG.setLetterTrap({mode:'auto'})">🎲 قرعة تلقائية</button>
      <button class="${cfg.mode === 'manual' ? 'sel' : ''}" onclick="MG.setLetterTrap({mode:'manual'})">✋ اختيار يدوي</button>
    </div>
    <p class="muted small">القرعة تستبعد الحروف النادرة/الصعبة: ظ، ذ، ث، ض، غ. اليدوي يقدر يختار أي حرف:</p>
    <div class="row letters-cat-chips">${LETTER_POOL.map(l =>
      `<button class="filter-btn ${cfg.mode === 'manual' && cfg.letter === l ? 'sel' : ''}" onclick="MG.setLetterTrap({letter:'${l}'})">${l}</button>`).join('')}</div>
    <label class="lbl">مدة الإجابة</label>
    <div class="seg">${[15,20,30].map(n => `<button class="${cfg.dur === n ? 'sel' : ''}" onclick="MG.setLetterTrap({dur:${n}})"><span class="num">${n}</span> ثانية</button>`).join('')}</div>
    <p class="muted small">جملة كاملة سليمة = ٣ نقاط، وإن زلّ لاعب أخذ كل سليم نقطة إضافية واحدة (لا تتضخم بعدد الزلّات). الفارغة أو القصيرة جدًا بلا نقاط، والمضيفون يقدرون اعتماد الزلّة أو إلغاءها عند الكشف.</p>
  </div>`;
}
function spotLieSettingsHtml(where) {
  const cfg = spotLieCfg(), domain = spotDomain(cfg.domain);
  if (!amAnyHost() || ui.tv || isSpectator())
    return `<div class="card letters-settings"><h3>🎭 إعدادات «المعلومة الكاذبة»</h3>
      <p class="muted">المجال: ${esc(domain.title)} · الجولات: <span class="num">${S.rounds}</span> ·
      الكتابة: <span class="num">${cfg.writeDur}</span> ثانية · التصويت: <span class="num">${cfg.voteDur}</span> ثانية</p>
      <p class="muted small">${esc(domain.hint)}. المصيب نقطتان، وصاحب الجمل نقطة خداع عن كل مصوّت غلط.</p></div>`;
  return `<div class="card letters-settings"><h3>🎭 إعدادات «المعلومة الكاذبة»</h3>
    ${roundsSegHtml(where)}
    <label class="lbl">مجال الجمل</label>
    <div class="row letters-cat-chips">${(D.SPOTLIE_DOMAINS || []).map(d =>
      `<button class="filter-btn ${cfg.domain === d.id ? 'sel' : ''}" onclick="MG.setSpotLie({domain:'${d.id}'})">${esc(d.title)}</button>`).join('')}</div>
    <p class="muted small">${esc(domain.hint)}<br>${esc(domain.example)}</p>
    <label class="lbl">مدة الكتابة السرية</label>
    <div class="seg">${[45,60,90].map(n => `<button class="${cfg.writeDur === n ? 'sel' : ''}" onclick="MG.setSpotLie({writeDur:${n}})"><span class="num">${n}</span> ثانية</button>`).join('')}</div>
    <label class="lbl">مدة التصويت لكل صاحب جمل</label>
    <div class="seg">${[20,30,45].map(n => `<button class="${cfg.voteDur === n ? 'sel' : ''}" onclick="MG.setSpotLie({voteDur:${n}})"><span class="num">${n}</span> ثانية</button>`).join('')}</div>
    <p class="muted small">كل مشارك يكتب حقيقتين وفبركة سرًا، ثم تُعرض جمل كل واحد دورًا بعد دور. المصيب نقطتان، وصاحب الجمل نقطة خداع عن كل مصوّت غلط، والجولة الأخيرة ×٢.</p>
  </div>`;
}
function highlightTrapText(text, banned) {
  const bannedNorm = trapNorm(banned).replace(/ /g, '')[0] || '';
  return [...String(text || '')].map(ch => {
    const n = trapNorm(ch).replace(/ /g, '');
    return n && n === bannedNorm ? `<mark class="trap-mark">${esc(ch)}</mark>` : esc(ch);
  }).join('');
}
// ---------- إعدادات وشاشات «العدّاد العكسي» و«نفس التفكير» ----------
function hotPotatoSettingsHtml(where) {
  const cfg = hotPotatoCfg();
  const rule = cfg.penalty === 'points'
    ? `أول انفجار ينهي الجولة: المنفجر يُخصم ${cfg.points} وبقية الأحياء +٢`
    : 'المنفجر يخرج من الجولة وتستمر حتى يبقى ناجٍ أخير يأخذ +٣';
  if (!amAnyHost() || ui.tv || isSpectator())
    return `<div class="card letters-settings"><h3>💣 إعدادات «العدّاد العكسي»</h3>
      <p class="muted">الجولات: <span class="num">${S.rounds}</span> · مؤقت كل دور: <span class="num">${cfg.dur}</span> ثانية ·
      العقوبة: ${cfg.penalty === 'points' ? `خصم <span class="num">${cfg.points}</span> نقاط` : 'خروج من الجولة'}</p>
      <p class="muted small">كل إجابة مقبولة +١ وتمرر العدّاد فورًا للي بعده داخل الموقع. الإجابة المكررة أو الشاطحة عن الفئة تُرفض دون تمرير ولا عقوبة. ${rule}.</p></div>`;
  return `<div class="card letters-settings"><h3>💣 إعدادات «العدّاد العكسي»</h3>
    ${roundsSegHtml(where)}
    <label class="lbl">مدة مؤقت كل دور</label>
    <div class="seg">${[10,15,20].map(n => `<button class="${cfg.dur === n ? 'sel' : ''}" onclick="MG.setHotPotato({dur:${n}})"><span class="num">${n}</span> ثوانٍ</button>`).join('')}</div>
    <label class="lbl">عقوبة الانفجار</label>
    <div class="seg">
      <button class="${cfg.penalty === 'out' ? 'sel' : ''}" onclick="MG.setHotPotato({penalty:'out'})">🚪 خروج من الجولة</button>
      <button class="${cfg.penalty === 'points' ? 'sel' : ''}" onclick="MG.setHotPotato({penalty:'points'})">➖ خصم نقاط</button>
    </div>
    ${cfg.penalty === 'points' ? `<label class="lbl">نقاط الخصم عند الانفجار</label>
    <div class="seg">${[2,3,5].map(n => `<button class="${cfg.points === n ? 'sel' : ''}" onclick="MG.setHotPotato({points:${n}})"><span class="num">${n}</span> نقاط</button>`).join('')}</div>` : ''}
    <p class="muted small">كل إجابة مقبولة +١ وتمرر العدّاد فورًا للي بعده «داخل الموقع» فقط بترتيب ثابت. المكررة بعد التطبيع (القهوة = قهوة) والشاطحة عن الفئة تُرفض دون تمرير ولا عقوبة. ${rule}. صاحب الدور إن صار برا الموقع يُتخطى دون عقوبة.</p>
  </div>`;
}
function hiveMindSettingsHtml(where) {
  const cfg = hiveMindCfg(), cat = hiveCat(cfg.cat);
  if (!amAnyHost() || ui.tv || isSpectator())
    return `<div class="card letters-settings"><h3>🧠 إعدادات «نفس التفكير»</h3>
      <p class="muted">الفئة: ${esc(cat.title)} · الجولات: <span class="num">${S.rounds}</span> ·
      مدة الكتابة: <span class="num">${cfg.dur}</span> ثانية</p>
      <p class="muted small">اكتب أول جواب يخطر ببال الكل سرًا. التطابق (٢+) = ٣ نقاط لكل عضو، وأكبر مجموعة +١، والفردية صفر.</p></div>`;
  return `<div class="card letters-settings"><h3>🧠 إعدادات «نفس التفكير»</h3>
    ${roundsSegHtml(where)}
    <label class="lbl">فئة الأسئلة</label>
    <div class="row letters-cat-chips">${(D.HIVEMIND_CATS || []).map(c =>
      `<button class="filter-btn ${cfg.cat === c.id ? 'sel' : ''}" onclick="MG.setHiveMind({cat:'${c.id}'})">${esc(c.title)}</button>`).join('')}</div>
    <label class="lbl">مدة الكتابة السرية</label>
    <div class="seg">${[20,30,45].map(n => `<button class="${cfg.dur === n ? 'sel' : ''}" onclick="MG.setHiveMind({dur:${n}})"><span class="num">${n}</span> ثانية</button>`).join('')}</div>
    <p class="muted small">سؤال مفتوح من فئة «${esc(cat.title)}»، وكل لاعب يكتب سرًا أول جواب يخطر ببال الكل. بعد الإغلاق تُطبّع النصوص عربيًا (إزالة «ال»، توحيد الهمزات وة/ه وى/ي) وتُجمع المتطابقة: التطابق ٣ نقاط لكل عضو، وأكبر مجموعة +١، والفردية صفر. المضيفون يقدرون دمج مرادف قريب عند الكشف.</p>
  </div>`;
}
function hotStatusHtml(g) {
  const hot = g.hot || {};
  return (hot.order || []).map(pid => {
    const p = playerById(pid); if (!p) return '';
    const dead = (hot.dead || []).includes(pid), inn = playerInSite(p);
    const cur = hot.currentId === pid && g.sub === 'play';
    const label = dead ? '💥 خرج' : !inn ? 'برا الموقع' : cur ? '💣 عنده العدّاد!' : '⏳ ينتظر';
    return `<span class="chip letters-status-chip ${inn && !dead ? '' : 'out-player'} ${cur ? 'hot-current-chip' : ''}">${playerAvatarHtml(p,'chip-avatar')} ${esc(p.name)} ${label}</span>`;
  }).join('');
}
function hotAnswersHtml(g) {
  const list = (g.hot && g.hot.answers) || [];
  if (!list.length) return '<p class="muted center small">لسا ما انقالت إجابة — أول إجابة مقبولة تمرر العدّاد</p>';
  return `<div class="card hot-answers"><h3>الإجابات المقبولة (${list.length})</h3>
    <div class="row" style="flex-wrap:wrap;gap:6px">${list.map(a =>
      `<span class="chip">${a.emoji} ${esc(a.text)}</span>`).join('')}</div>
    <p class="muted small">المكررة والشاطحة عن الفئة تُرفض ولا تمرر العدّاد</p></div>`;
}
function hotBoomHtml(g) {
  const ex = g.hot && g.hot.exploded;
  const p = ex ? playerById(ex.pid) : null;
  const canDecide = amAnyHost() && !ui.tv && !isSpectator() && ex && !ex.cancelled &&
    !(g.hot.decisions || {})[ex.turnId];
  return `<div class="card center hot-boom" role="alert">
    <div class="hot-boom-icon">💥</div>
    <h2>انفجر العدّاد على ${p ? p.emoji + ' ' + esc(p.name) : 'لاعب'}!</h2>
    <p class="muted">${g.cfg && g.cfg.penalty === 'points'
      ? `العقوبة: خصم ${g.cfg.points} نقاط، وبقية الأحياء +٢ — تنتهي الجولة`
      : (g.hot.finishedReason === 'survivor' ? 'بقي ناجٍ أخير يأخذ +٣ 🏆' : 'خرج من الجولة — العدّاد يكمل عند البقية')}</p>
    ${canDecide ? `<button type="button" class="btn amber" onclick="MG.hotDecision('cancel-boom')">↩️ إلغاء الانفجار (للمضيفين)</button>` : ''}
  </div>`;
}
function hotPlayHtml(g) {
  const hot = g.hot || {};
  const cur = playerById(hot.currentId);
  const mine = hot.currentId === me.id && !isSpectator() && !ui.tv;
  const dead = (hot.dead || []).includes(me.id);
  let body = `<div class="prompt">💣 ${esc(g.prompt)}</div>
    <div class="card center hot-turn">
      <div class="muted">العدّاد عند</div>
      <div class="hot-current">${cur ? playerAvatarHtml(cur,'hot-avatar') + ' ' + esc(cur.name) : '—'} ${mine ? '(أنت!)' : ''}</div>
      <p class="muted small">${g.cfg && g.cfg.penalty === 'points'
        ? `إجابة مقبولة +١ وتمرير فوري — الانفجار يخصم ${g.cfg.points} وينهي الجولة`
        : 'إجابة مقبولة +١ وتمرير فوري — الانفجار يخرج صاحب الدور حتى ناجٍ أخير +٣'}</p>
    </div>`;
  if (g.sub === 'boom') body += hotBoomHtml(g);
  else if (mine) body += AnswerInputBar({ id: 'ans-in', big: true,
      placeholder: 'جاوب بسرعة قبل ما ينفجر العدّاد…', label: 'إرسال وتمرير 💣' });
  else if (dead) body += '<div class="card center">💥 خرجت من هذه الجولة — تفرج على البقية وادخل الجولة التالية</div>';
  else body += `<p class="muted center">بانتظار إجابة ${cur ? esc(cur.name) : 'صاحب الدور'} — جهّز إجابتك من الحين ⏳</p>`;
  body += `<div class="row letters-status" data-hot-status>${hotStatusHtml(g)}</div>` + hotAnswersHtml(g);
  return body;
}
function hotRevealHtml(g) {
  const mult = (g.hot && g.hot.mult) || 1;
  const ex = g.hot && g.hot.exploded;
  const canCancel = amAnyHost() && !ui.tv && !isSpectator() && ex && !ex.cancelled &&
    !(g.hot.decisions || {})[ex.turnId];
  return `<div class="review-head"><span>النتيجة 🎉</span>${mult === 2 ? '<span class="badge amber">مضاعفة ×٢</span>' : ''}${g.revealNote ? `<span class="review-stop-note">${esc(g.revealNote)}</span>` : ''}</div>
    ${ex && !ex.cancelled ? hotBoomHtml(g) : ''}
    ${canCancel ? `<div class="center" style="margin:10px 0"><button type="button" class="btn amber" onclick="MG.hotDecision('cancel-boom')">↩️ إلغاء الانفجار وتعديل النقاط (للمضيفين)</button></div>` : ''}
    <div class="card">${hotRows(g).map(row => `<div class="result-row">
      <div style="flex:1"><b>${esc(row.label)}</b><div class="muted small">${esc(row.detail)}</div></div>
      <span class="badge">${row.pts >= 0 ? '+' : ''}<span class="num">${fmtPts(row.pts * mult)}</span></span>
    </div>`).join('')}</div>
    ${hotAnswersHtml(g)}
    <h3 class="section-title-sm">لوحة الصدارة</h3>${teamsBarHtml()}${leaderboardHtml()}
    ${amAnyHost() && !ui.tv && !isSpectator() ? `<button class="btn review-next" style="margin-top:12px" onclick="MG.next()">${g.round >= g.rounds ? 'شاشة التتويج' : 'الجولة التالية'}</button>`
      : '<p class="muted center">بانتظار المضيف للجولة التالية...</p>'}`;
}
function hiveStatusHtml(g) {
  const pool = g.participants ? S.players.filter(p => g.participants.includes(p.id)) : S.players;
  return pool.map(p => {
    const done = g.submitted.includes(p.id), inn = playerInSite(p);
    return `<span class="chip letters-status-chip ${inn ? '' : 'out-player'}">${playerAvatarHtml(p,'chip-avatar')} ${esc(p.name)} ${done ? '✅ خلّص!' : inn ? '✍️ يكتب...' : 'برا الموقع'}</span>`;
  }).join('');
}
function hiveRevealHtml(g) {
  const mult = (g.hive && g.hive.mult) || 1;
  const groups = [...((g.hive && g.hive.groups) || [])]
    .sort((a, b) => b.pids.length - a.pids.length || b.ptsEach - a.ptsEach);
  const canMerge = amAnyHost() && !ui.tv && !isSpectator() && groups.length >= 2;
  const sel = ui.hiveMergeSel || '';
  return `<div class="review-head"><span>🧠 نفس التفكير — النتيجة 🎉</span>${mult === 2 ? '<span class="badge amber">مضاعفة ×٢</span>' : ''}${g.revealNote ? `<span class="review-stop-note">${esc(g.revealNote)}</span>` : ''}</div>
    <div class="card">${groups.map(gr => `<div class="result-row hive-group ${gr.biggest ? 'hive-biggest' : ''}">
      <div style="flex:1"><b>${esc(gr.label)}</b>
        ${gr.pids.length >= 2 ? `<span class="badge">تطابق <span class="num">${gr.pids.length}</span></span>` : '<span class="badge amber">فردية</span>'}
        ${gr.biggest ? '<span class="badge amber">⭐ أكبر مجموعة +١</span>' : ''}
        ${gr.merged ? '<span class="badge blue">مدموجة بقرار مضيف</span>' : ''}
        <div class="muted small">${gr.pids.map(pid => { const p = playerById(pid);
          return p ? `${p.emoji} ${esc(p.name)}${gr.texts && gr.texts[pid] && gr.texts[pid] !== gr.label ? ' («' + esc(gr.texts[pid]) + '»)' : ''}` : 'لاعب'; }).join('، ')}</div>
        ${canMerge ? `<div class="row" style="margin-top:8px">
          ${sel === gr.id
            ? '<span class="chip">مختارة للدمج — اختر المجموعة الثانية</span><button type="button" class="btn sm ghost" onclick="MG.hiveMergePick(\'\')">إلغاء الاختيار</button>'
            : sel
              ? `<button type="button" class="btn sm amber" onclick="MG.hiveMergePick('${gr.id}')">🔀 ادمج المختارة مع هذه</button>`
              : `<button type="button" class="btn sm ghost" onclick="MG.hiveMergePick('${gr.id}')">🔀 اختيار للدمج</button>`}
        </div>` : ''}
      </div>
      <span class="badge">+<span class="num">${fmtPts(gr.ptsEach * mult)}</span> لكل عضو</span>
    </div>`).join('') || '<p class="muted center">ما وصلت إجابات هذه الجولة</p>'}</div>
    ${canMerge ? '<p class="muted center small">🔀 دمج مرادف قريب (للمضيفين فقط): اختر مجموعتين فيُعاد حساب النقاط فورًا</p>' : ''}
    <h3 class="section-title-sm">لوحة الصدارة</h3>${teamsBarHtml()}${leaderboardHtml()}
    ${amAnyHost() && !ui.tv && !isSpectator() ? `<button class="btn review-next" style="margin-top:12px" onclick="MG.next()">${g.round >= g.rounds ? 'شاشة التتويج' : 'الجولة التالية'}</button>`
      : '<p class="muted center">بانتظار المضيف للجولة التالية...</p>'}`;
}
function letterTrapRevealHtml(g) {
  const judge = g.trapJudge || { entries: [], mult: 1 };
  const canDecide = amAnyHost() && !ui.tv && !isSpectator();
  return `<div class="review-head"><span>النتيجة 🎉</span>${judge.mult === 2 ? '<span class="badge amber">مضاعفة ×٢</span>' : ''}</div>
    <p class="review-how">الحرف الممنوع: <b class="trap-letter-inline">«${esc(g.bannedLetter)}»</b> —
      السليم ٣ نقاط${judge.anySlip ? ' + نقطة إضافية لوجود زلّة' : ''}</p>
    <div class="card">${judge.entries.map(e => `<div class="result-row trap-row">
      <div style="flex:1"><b>${e.emoji} ${esc(e.name)}</b>
        ${e.status === 'clean' ? '<span class="badge">✅ سليمة</span>' : e.status === 'slip' ? `<span class="badge trap-slip-badge">⛔ زلّة بالحرف «${esc(g.bannedLetter)}»</span>` : '<span class="badge amber">⚠️ ناقصة/قصيرة</span>'}
        ${e.decision ? `<span class="badge blue">${e.decision === 'cancel' ? 'أُلغيت الزلّة بقرار مضيف' : 'اعتُمدت الزلّة بقرار مضيف'}</span>` : ''}
        <div class="trap-answer">${e.text ? highlightTrapText(e.text, g.bannedLetter) : '<span class="muted">— ما وصلت إجابة</span>'}</div>
        ${canDecide && e.autoStatus === 'slip' && !e.decision ? `<div class="row" style="margin-top:8px">
          <button type="button" class="btn sm" onclick="MG.trapDecision('${e.pid}','approve')">✅ اعتماد الزلّة</button>
          <button type="button" class="btn sm ghost" onclick="MG.trapDecision('${e.pid}','cancel')">↩️ إلغاء الزلّة</button></div>` : ''}
      </div>
      <span class="badge">+<span class="num">${fmtPts(e.pts * judge.mult)}</span></span>
    </div>`).join('') || '<p class="muted center">ما وصلت إجابات هذه الجولة</p>'}</div>
    <h3 class="section-title-sm">لوحة الصدارة</h3>${teamsBarHtml()}${leaderboardHtml()}
    ${amAnyHost() && !ui.tv && !isSpectator() ? `<button class="btn review-next" style="margin-top:12px" onclick="MG.next()">${g.round >= g.rounds ? 'شاشة التتويج' : 'الجولة التالية'}</button>`
      : '<p class="muted center">بانتظار المضيف للجولة التالية...</p>'}`;
}
function spotStatusHtml() {
  const g = S.game;
  const pool = g.participants ? S.players.filter(p => g.participants.includes(p.id)) : S.players;
  return pool.filter(p => !(g.sub === 'vote' && g.spot && p.id === g.spot.ownerId)).map(p => {
    const done = g.submitted.includes(p.id), inn = playerInSite(p);
    const label = g.sub === 'write' ? (done ? '✅ خلّص!' : inn ? '✍️ يكتب...' : 'برا الموقع')
      : (done ? 'صوّت ✅' : inn ? 'ينتظر ⏳' : 'برا الموقع');
    return `<span class="chip letters-status-chip ${inn ? '' : 'out-player'}">${playerAvatarHtml(p,'chip-avatar')} ${esc(p.name)} ${label}</span>`;
  }).join('');
}
function spotWriteHtml(g) {
  syncSpotContext();
  const domain = spotDomain(g.domain), mine = g.submitted.includes(me.id);
  const labels = ['الجملة الأولى', 'الجملة الثانية', 'الجملة الثالثة'];
  return `<div class="prompt">🎭 اكتب حقيقتين وفبركة سرًا</div>
    <div class="card"><b>المجال: ${esc(domain.title)}</b>
      <p class="muted" style="margin-bottom:0">${esc(domain.hint)}<br>${esc(domain.example)}</p></div>
    <div class="spot-form" data-spot-ctx="${esc(spotLocal.ctx)}">
      ${labels.map((label, i) => `<label class="letter-field">
        <span class="letter-cat">${label} ${spotLocal.lieIndex === i ? '<span class="badge trap-slip-badge">🤥 هذه فبركتي</span>' : ''}</span>
        <input class="field spot-input" id="spot-in-${i}" type="text" maxlength="140" autocomplete="off"
          placeholder="اكتب جملة كاملة…" enterkeyhint="${i === 2 ? 'done' : 'next'}"
          value="${esc(spotLocal.values[i] || '')}" oninput="MG.spotInput(${i},this.value)"
          onkeydown="MG.spotKey(event,${i})">
        <button type="button" class="btn sm ${spotLocal.lieIndex === i ? 'amber' : 'ghost'}" data-spot-lie="${i}"
          onclick="MG.spotLiePick(${i})">${spotLocal.lieIndex === i ? '🤥 هذه هي الفبركة' : 'اجعلها الفبركة'}</button>
      </label>`).join('')}
    </div>
    <button type="button" class="btn big amber letters-stop" id="spot-submit-btn" onclick="MG.submitSpot(this)">
      ${mine ? '✅ تم الإرسال سرًا — تحديث جُمَلي' : '🔒 إرسال الجمل سرًا'}</button>
    <div class="sent-status center" data-spot-sent role="status" ${spotLocal.sentCtx === spotLocal.ctx ? '' : 'hidden'}>تم الإرسال ✅ جملك وفبركتك سرية حتى دورك 🔒</div>
    <div class="row letters-status" data-spot-status>${spotStatusHtml()}</div>
    ${submittedNote(g)}`;
}
function spotOptionsHtml(g, reveal) {
  const options = reveal ? reveal.options : (g.spot && g.spot.options) || [];
  const owner = playerById(reveal ? reveal.ownerId : g.spot && g.spot.ownerId);
  const mine = g.submitted.includes(me.id);
  const iAmOwner = !reveal && g.spot && g.spot.ownerId === me.id;
  const nums = ['١', '٢', '٣'];
  return `<div class="prompt">🎭 جمل ${owner ? owner.emoji + ' ' + esc(owner.name) : 'صاحب الدور'} — أي وحدة الفبركة؟</div>
    <div class="spot-options">${options.map((text, i) => {
      const voters = reveal ? Object.entries(reveal.votes || {}).filter(([, v]) => v === i).map(([pid]) => playerById(pid)).filter(Boolean) : [];
      const isLie = reveal && reveal.lieIndex === i;
      const inner = `<span class="spot-num num">${nums[i]}</span><span class="spot-text">${esc(text)}</span>
        ${reveal ? `<span class="badge ${isLie ? 'trap-slip-badge' : ''}">${isLie ? '🤥 هذه الفبركة' : '✅ حقيقة'}</span>
          <span class="muted small">${voters.length ? 'صوّت لها: ' + voters.map(p => p.emoji + ' ' + esc(p.name)).join('، ') : 'ما صوّت لها أحد'}</span>` : ''}`;
      if (reveal || ui.tv || isSpectator() || iAmOwner || mine || (g.participants && !g.participants.includes(me.id)))
        return `<div class="spot-option ${isLie ? 'is-lie' : ''}">${inner}</div>`;
      return `<button type="button" class="spot-option vote-btn" onclick="MG.spotVote(${i},this)">${inner}</button>`;
    }).join('')}</div>`;
}
function spotTurnRevealHtml(g) {
  const tr = g.spot && g.spot.turnReveal;
  if (!tr) return '<div class="card center">جارٍ تجهيز كشف الدور…</div>';
  const owner = playerById(tr.ownerId);
  const gains = Object.entries(tr.delta || {}).sort((a, b) => b[1] - a[1]);
  return `${spotOptionsHtml(g, tr)}
    <div class="card"><h3>نقاط هذا الدور${tr.mult === 2 ? ' <span class="badge amber">×٢</span>' : ''}</h3>
      ${gains.length ? gains.map(([pid, pts]) => { const p = playerById(pid);
        return `<div class="result-row"><b>${p ? p.emoji + ' ' + esc(p.name) : 'لاعب'}</b>
          <span class="muted small">${pid === tr.ownerId ? 'نقاط خداع' : 'كشف الفبركة'}</span>
          <span class="badge">+<span class="num">${fmtPts(pts * tr.mult)}</span></span></div>`; }).join('')
        : '<p class="muted center">ما أحد صوّت في هذا الدور — لا نقاط</p>'}
      <p class="muted small">المصيب نقطتان، و${owner ? esc(owner.name) : 'صاحب الجمل'} نقطة خداع عن كل مصوّت غلط.</p>
      ${tr.approvedBy ? '<p class="center"><span class="badge">✅ اعتُمدت النتيجة في سجل الجولة</span></p>' : ''}
    </div>
    ${amAnyHost() && !ui.tv && !isSpectator() ? `<button type="button" class="btn big amber" style="width:100%" onclick="MG.spotApproveNext()">${tr.approvedBy ? 'الدور التالي ⏭️' : '✅ اعتماد النتيجة والدور التالي ⏭️'}</button>`
      : '<p class="muted center">بانتظار اعتماد المضيف والانتقال للدور التالي...</p>'}
    <h3 class="section-title-sm">لوحة الصدارة</h3>${teamsBarHtml()}${leaderboardHtml()}`;
}

function lettersSettingsHtml(where) {
  const cfg = lettersCfg();
  const allCats = [...LETTER_CATS_DEFAULT, ...LETTER_CATS_OPTIONAL, ...cfg.cats.filter(c => !LETTER_CATS_DEFAULT.includes(c) && !LETTER_CATS_OPTIONAL.includes(c))];
  if (!isHost || ui.tv || isSpectator())
    return `<div class="card letters-settings"><h3>✍️ إعدادات الجولة</h3>
      <p class="muted">الجولات: <span class="num">${S.rounds}</span> · ${cfg.stop ? '🛑 ستوب! أول من يخلص يوقف الجولة' : `${metaIcon('clock')} <span class="num">${cfg.dur}</span> ثانية`} · الفئات: ${cfg.cats.map(esc).join('، ')}</p></div>`;
  return `<div class="card letters-settings"><h3>✍️ إعدادات «اسم حيوان جماد»</h3>
    ${roundsSegHtml(where)}
    <label class="lbl" style="margin-top:0">مدة الجولة</label>
    <div class="seg">${[45,60,90].map(n => `<button class="${!cfg.stop && cfg.dur === n ? 'sel' : ''}" onclick="MG.setLettersDur(${n})"><span class="num">${n}</span> ثانية</button>`).join('')}
      <button class="${cfg.stop ? 'sel' : ''}" onclick="MG.setLettersDur('stop')">🛑 ستوب! (أول من يخلص)</button></div>
    <label class="lbl">الفئات (اختر فئتين على الأقل)</label>
    <div class="row letters-cat-chips">${allCats.map((c, i) =>
      `<button class="filter-btn ${cfg.cats.includes(c) ? 'sel' : ''}" onclick="MG.toggleLettersCat(${i})">${esc(c)}</button>`).join('')}</div>
    <div class="row" style="margin-top:10px">
      <input class="field" id="letters-cat-in-${where}" maxlength="20" placeholder="فئة من عندك… مثال: أكلة"
        value="${esc(ui.lettersCatDraft || '')}" oninput="MG.lettersCatDraft(this.value)"
        onkeydown="if(event.key==='Enter'){event.preventDefault();MG.addLettersCat('${where}')}">
      <button class="btn sm blue" onclick="MG.addLettersCat('${where}')">➕ أضف فئة</button>
    </div>
    <label class="checkline"><input type="checkbox" ${cfg.excludeHard ? 'checked' : ''}
      onchange="MG.toggleLettersHard(this.checked)"> استبعد الحروف الصعبة (ظ، ذ، ث)</label>
    <p class="muted small">الحرف يظهر بشاشة «تجهّز!» ثم تبدأ الجولة للكل معًا، ولا يتكرر في نفس الجلسة. الفريدة ١٠ نقاط والمكررة ٥. زر «💡 مساعدة · ١٠» يكشف مثالًا صحيحًا ويخصم ١٠ من نقاط الجولة (مرة لكل فئة). التصحيح تلقائي للفئات المعروفة ومنها فعل/أكلة/لون، والكلمة غير المعروفة والفئات المخصصة يحسمها تصويت اللاعبين بالأغلبية (والمضيف عند التعادل). وستوب لا يعمل إلا إذا كل إجاباتك تبدأ بالحرف وبلا تكرار عبثي.</p>
  </div>`;
}
function lettersStatusHtml() {
  const g = S.game;
  const pool = g.participants ? S.players.filter(p => g.participants.includes(p.id)) : S.players;
  const doneN = pool.filter(p => g.submitted.includes(p.id)).length;
  return `<span class="chip letters-progress-chip">تقدم اللعبة · انتهى <b class="num">${doneN}</b> من <b class="num">${pool.length}</b></span>` +
    pool.map(p => {
      const done = g.submitted.includes(p.id), inn = playerInSite(p);
      return `<span class="chip letters-status-chip ${inn ? '' : 'out-player'}">${playerAvatarHtml(p,'chip-avatar')} ${esc(p.name)} ${done ? '✅ انتهى' : (inn ? '✍️ يلعب' : 'برا الموقع')}</span>`;
    }).join('');
}
function lettersRoundProgressHtml(g) {
  const pct = g.rounds ? Math.round(g.round / g.rounds * 100) : 0;
  return `<div class="letters-round-progress" role="progressbar" aria-valuenow="${g.round}" aria-valuemax="${g.rounds}" aria-label="الجولة ${g.round} من ${g.rounds}">
    <span class="letters-round-label">الجولة <b class="num">${g.round}</b> من <b class="num">${g.rounds}</b>${g.final ? ' · الأخيرة ×٢' : ''}</span>
    <span class="letters-round-track"><span class="letters-round-fill" style="width:${pct}%"></span></span></div>`;
}
function lettersReadyHtml(g) {
  return `<div class="letters-ready">
    <div class="letters-ready-title">تجهّز!</div>
    <div class="letters-ready-letter" aria-label="حرف الجولة">${esc(g.letter || '؟')}</div>
    <div class="letters-ready-name">حرف ${esc(letterName(g.letter))}</div>
    <div class="letters-ready-dots" aria-hidden="true"><span></span><span></span><span></span></div>
    <p class="muted">الفئات: ${g.cats.map(esc).join(' · ')}</p></div>`;
}
function lettersLetterCardHtml(g, timer) {
  const pool = g.participants ? S.players.filter(p => g.participants.includes(p.id)) : S.players;
  const doneN = pool.filter(p => g.submitted.includes(p.id)).length;
  return `<div class="letters-letter-card">
    <div class="letters-letter-square" aria-label="الحرف الحالي">${esc(g.letter || '؟')}</div>
    <div class="letters-letter-text"><span class="letters-letter-kicker">الحرف الحالي</span>
      <b>حرف ${esc(letterName(g.letter))}</b>
      <span class="letters-letter-hint">إجابة واحدة لكل خانة تبدأ به</span></div>
    <div class="letters-letter-side"><span class="letters-letter-timer">${timer || ''}</span>
      <span class="letters-letter-state" data-letters-state>${doneN ? 'انتهى ' + doneN + ' من ' + pool.length : 'في انتظار أول إرسال'}</span></div></div>`;
}

// v82: مع الكيبورد فئة واحدة كبيرة وحدة وحدة (اختيار عبدالله)؛ بلا كيبورد الكل معًا.
// كل الحقول تبقى في DOM دائمًا (إجابات/مسودة/ستوب كما هي) وCSS وحده يخفي غير الحالية.
function lettersCatLabel(cat) {
  const id = lettersCatId(cat), meta = id ? LETTER_CAT_META[id] : null;
  return meta ? meta.label : cat;
}
function lettersStopState(g) {
  const answers = g.cats.map((_, i) => String(lettersLocal.values[i] || '').trim());
  const filled = answers.filter(Boolean).length;
  const missing = g.cats.filter((_, i) => !answers[i]);
  const bad = g.cats.filter((_, i) => answers[i] && !lettersPrelim(answers[i], g.letter));
  const ready = !missing.length && !bad.length;
  let reason = '';
  if (g.cfg && g.cfg.stop) {
    if (ready) reason = 'جاهز للستوب ✅ كل الإجابات مقبولة مبدئيًا';
    else {
      const parts = [];
      if (missing.length) parts.push('باقي: ' + missing.map(lettersCatLabel).join('، '));
      if (bad.length) parts.push('صحّح: ' + bad.map(lettersCatLabel).join('، ') + ' (لازم تبدأ بحرف ' + g.letter + ' ومو تكرار عبثي)');
      reason = 'ستوب مقفل — ' + parts.join(' · ');
    }
  } else {
    reason = filled === g.cats.length ? 'عبّيت الكل ✅ تقدر تسلّم'
      : 'عبّيت ' + filled + ' من ' + g.cats.length + ' — باقي: ' + missing.map(lettersCatLabel).join('، ');
  }
  return { answers, filled, missing, bad, ready, reason };
}
function lettersSoloNavHtml(g, locked) {
  const st = lettersStopState(g);
  const chips = g.cats.map((cat, i) => {
    const id = lettersCatId(cat), meta = id ? LETTER_CAT_META[id] : null;
    const filled = !!String(lettersLocal.values[i] || '').trim();
    const cur = i === lettersLocal.activeIdx;
    return `<button type="button" class="letters-solo-chip${cur ? ' cur' : ''}${filled ? ' filled' : ''}" data-solo-chip="${i}" ${locked ? 'disabled' : ''}
      aria-current="${cur ? 'true' : 'false'}" aria-label="فئة ${esc(lettersCatLabel(cat))}${filled ? ' معبأة' : ''}"
      onpointerdown="MG.lettersNavBtn(event,${i})" onclick="MG.lettersGoClick(${i})">${meta ? meta.icon : '✍️'} ${esc(lettersCatLabel(cat))}${filled ? ' ✓' : ''}</button>`;
  }).join('');
  return `<div class="letters-solo-nav" data-letters-solo-nav>
    <div class="letters-solo-top"><span class="letters-solo-filled">عبّيت <b class="num" data-letters-filled>${st.filled}</b> من <b class="num">${g.cats.length}</b></span>
      <span class="letters-solo-cur" data-solo-cur>الفئة <b class="num">${lettersLocal.activeIdx + 1}</b>/<b class="num">${g.cats.length}</b>: ${esc(lettersCatLabel(g.cats[lettersLocal.activeIdx] || ''))}</span></div>
    <div class="letters-solo-chips" role="group" aria-label="فئات الإجابة">${chips}</div>
    <div class="letters-solo-btns">
      <button type="button" class="btn ghost letters-solo-prev" data-solo-prev ${locked || lettersLocal.activeIdx <= 0 ? 'disabled' : ''}
        onpointerdown="MG.lettersNavBtn(event,${lettersLocal.activeIdx - 1})" onclick="MG.lettersNavClick(-1)">‹ السابقة</button>
      <button type="button" class="btn letters-solo-next" data-solo-next ${locked || lettersLocal.activeIdx >= g.cats.length - 1 ? 'disabled' : ''}
        onpointerdown="MG.lettersNavBtn(event,${lettersLocal.activeIdx + 1})" onclick="MG.lettersNavClick(1)">التالية ›</button>
    </div>
  </div>`;
}
// تحديث موضعي خفيف لحالة الوحدة-وحدة وستوب بلا إعادة رسم (الكيبورد والتركيز يبقيان)
function syncLettersSoloDom() {
  const g = S && S.game; if (!g || g.mech !== 'letters' || g.sub !== 'play') return;
  syncLettersContext();
  lettersLocal.activeIdx = Math.max(0, Math.min(g.cats.length - 1, lettersLocal.activeIdx || 0));
  document.querySelectorAll('[data-letter-card]').forEach(el =>
    el.classList.toggle('active-cat', Number(el.dataset.letterCard) === lettersLocal.activeIdx));
  document.querySelectorAll('[data-solo-chip]').forEach(el => {
    const i = Number(el.dataset.soloChip);
    const filled = !!String(lettersLocal.values[i] || '').trim();
    el.classList.toggle('cur', i === lettersLocal.activeIdx);
    el.classList.toggle('filled', filled);
    el.setAttribute('aria-current', i === lettersLocal.activeIdx ? 'true' : 'false');
    const cat = g.cats[i], id = lettersCatId(cat), meta = id ? LETTER_CAT_META[id] : null;
    el.innerHTML = (meta ? meta.icon : '✍️') + ' ' + esc(lettersCatLabel(cat)) + (filled ? ' ✓' : '');
  });
  const cur = document.querySelector('[data-solo-cur]');
  if (cur) cur.innerHTML = 'الفئة <b class="num">' + (lettersLocal.activeIdx + 1) + '</b>/<b class="num">' + g.cats.length + '</b>: ' + esc(lettersCatLabel(g.cats[lettersLocal.activeIdx] || ''));
  const prev = document.querySelector('[data-solo-prev]'), next = document.querySelector('[data-solo-next]');
  if (prev) { prev.disabled = lettersLocal.isLocked || lettersLocal.activeIdx <= 0;
    prev.setAttribute('onpointerdown', 'MG.lettersNavBtn(event,' + (lettersLocal.activeIdx - 1) + ')'); }
  if (next) { next.disabled = lettersLocal.isLocked || lettersLocal.activeIdx >= g.cats.length - 1;
    next.setAttribute('onpointerdown', 'MG.lettersNavBtn(event,' + (lettersLocal.activeIdx + 1) + ')'); }
  const st = lettersStopState(g);
  document.querySelectorAll('[data-letters-filled]').forEach(el => { el.textContent = st.filled; });
  document.querySelectorAll('[data-letters-stop-reason]').forEach(el => { el.textContent = st.reason; });
  const btn = document.getElementById('letters-stop-btn');
  if (btn && g.cfg && g.cfg.stop)
    btn.disabled = lettersLocal.isLocked || !st.ready;
}
function lettersCatCardHtml(g, cat, i, locked) {
  const id = lettersCatId(cat), meta = id ? LETTER_CAT_META[id] : null;
  const helpWord = myLettersHelp(g)[i] || '';
  const usedHelp = !!helpWord || ((g.helpUsed && g.helpUsed[me.id]) || []).includes(i);
  const hint = meta ? meta.hint(g.letter) : 'اكتب «' + cat + '» يبدأ بحرف ' + letterName(g.letter);
  return `<div class="letter-card letter-card-${id || 'custom'}${i === lettersLocal.activeIdx ? ' active-cat' : ''}" data-letter-card="${i}">
    <div class="letter-card-head"><span class="letter-card-cat">${meta ? meta.icon : '✍️'} ${esc(meta ? meta.label : cat)}</span>
      <button type="button" class="letter-help-btn" data-help-btn="${i}" ${usedHelp || locked ? 'disabled' : ''}
        onclick="MG.lettersHelp(${i},this)" aria-label="مساعدة ${esc(cat)} بخصم 10 نقاط"><span class="help-full">💡 مساعدة · <span class="num">10</span></span><span class="help-short">💡 <span class="num">10</span></span></button></div>
    <input class="field letters-input" id="letter-in-${i}" type="text" maxlength="40"
      placeholder="${esc(hint)}" autocomplete="off" autocapitalize="off"
      enterkeyhint="${i === g.cats.length - 1 ? 'done' : 'next'}"
      value="${esc(lettersLocal.values[i] || '')}" ${locked ? 'disabled readOnly' : ''}
      oninput="MG.letterInput(${i},this.value)" onkeydown="MG.letterKey(event,${i})" onfocus="MG.letterFocus(${i})">
    <div class="letter-help-word" data-help-word="${i}" ${helpWord ? '' : 'hidden'}>💡 مثال: <b>${esc(helpWord)}</b> · خُصم <span class="num">10</span></div>
  </div>`;
}
// نموذج الحقول محفوظ كعقدة واحدة عبر إعادة الرسم، فالمثال والزر يُحدّثان في مكانهما
function syncLettersHelpDom() {
  const g = S && S.game; if (!g || g.mech !== 'letters') return;
  const items = myLettersHelp(g);
  document.querySelectorAll('[data-help-word]').forEach(el => {
    const w = items[el.dataset.helpWord] || '';
    el.hidden = !w;
    if (w) el.innerHTML = '💡 مثال: <b>' + esc(w) + '</b> · خُصم <span class="num">10</span>';
  });
  document.querySelectorAll('[data-help-btn]').forEach(btn => {
    const i = Number(btn.dataset.helpBtn);
    if (items[i] || ((g.helpUsed && g.helpUsed[me.id]) || []).includes(i)) btn.disabled = true;
  });
}
function lettersPlayHtml(g) {
  syncLettersContext();
  const mine = g.submitted.includes(me.id);
  const filled = g.cats.filter((_, i) => String(lettersLocal.values[i] || '').trim()).length;
  if (g.sub === 'draw')
    return lettersRoundProgressHtml(g) + `<div class="card center letters-draw">${lettersReadyHtml(g)}</div>`;
  if (g.sub === 'collect') {
    const banner = g.stopRound ? lettersStopBannerText(g.stopRound)
      : (lettersLocal.stopBanner ? lettersStopBannerText(lettersLocal.stopBanner) : '');
    return `${banner ? `<div class="letters-stop-banner" data-letters-stop-banner role="status">${esc(banner)}</div>` : ''}
    <div class="card center letters-collect">
      <div class="letter-big sm">${esc(g.letter)}</div>
      <h3>${g.collectReason === 'stop' ? 'أُقفلت الإجابات 🔒' : '⏰ انتهى الوقت!'}</h3>
      <p class="muted">جاري سحب إجابات الباقين...</p>
      <div class="row letters-status" data-letters-status>${lettersStatusHtml()}</div></div>`;
  }
  const locked = lettersLocal.isLocked && lettersLocal.lockedRoundId === (g.roundId || '');
  return `${locked && lettersLocal.stopBanner ? `<div class="letters-stop-banner" data-letters-stop-banner role="status">${esc(lettersStopBannerText(lettersLocal.stopBanner))}</div>` : ''}
    ${lettersRoundProgressHtml(g)}
    ${lettersLetterCardHtml(g, g.cfg && g.cfg.stop ? countupTimerHtml(g.startedAt) : timerHtml(g.endsAt, g.dur))}
    ${g.cfg && g.cfg.stop ? '<p class="muted center small">🛑 أول من يملأ كل الفئات ويضغط «ستوب!» يوقف الجولة</p>' : ''}
    <div class="letters-form" data-letters-ctx="${esc(lettersLocal.ctx)}">
      ${g.cats.map((cat, i) => lettersCatCardHtml(g, cat, i, locked)).join('')}
    </div>
    <p class="muted center small">عبّيت <span class="num" data-letters-filled>${filled}</span> من <span class="num">${g.cats.length}</span></p>
    <button type="button" class="btn big amber letters-stop" id="letters-stop-btn" ${locked ? 'disabled' : ''} onclick="MG.submitLetters(this)">
      ${g.cfg && g.cfg.stop ? (mine ? '🛑 ستوب! تم التسليم ✅' : '🛑 ستوب!') : (mine ? '✅ تم التسليم — تحديث إجاباتي' : 'تسليم الإجابات')}</button>
    <div class="sent-status center" data-letters-sent role="status" ${lettersLocal.sentCtx === lettersLocal.ctx ? '' : 'hidden'}>تم الإرسال ✅ إجاباتك سرية حتى التصحيح 🔒</div>
    <div class="row letters-status" data-letters-status>${lettersStatusHtml()}</div>
    ${amAnyHost() && !ui.tv ? '<button type="button" class="btn ghost" onclick="MG.hostCloseLetters()">🔒 إقفال وجمع الآن (مضيف)</button>' : ''}
    ${submittedNote(g)}`;
}
function lettersReviewHtml(g) {
  const judge = g.judge || { entries: [], delta: {}, mult: 1 };
  const mult = judge.mult || 1;
  const canEdit = amAnyHost() && !ui.tv && !isSpectator(); // تعديل سريع للمضيفين فقط
  const pids = [...new Set(judge.entries.map(e => e.pid))];
  const totals = pids.map(pid => ({ p: playerById(pid) || { emoji: '🙂', name: 'لاعب' },
      pts: (judge.delta[pid] || 0) * mult })).sort((a, b) => b.pts - a.pts);
  const pendingN = judge.entries.filter(e => e.pending).length;
  const badge = e => e.pending
    ? '<span class="badge letters-badge pending">❓ تصويت اللاعبين</span>'
    : !e.accepted || !(e.valid || e.decidedBy) || !e.pts
    ? '<span class="badge letters-badge bad">❌ 0</span>'
    : e.duplicate ? '<span class="badge letters-badge dup">🔁 +5</span>'
    : '<span class="badge letters-badge ok">✅ +10</span>';
  const cell = (pid, catIdx) => {
    const idx = judge.entries.findIndex(e => e.pid === pid && e.catIdx === catIdx);
    const e = judge.entries[idx];
    const cat = g.cats[catIdx] || '';
    if (!e) return `<div class="letters-review-cell"><div class="letters-review-cat">${esc(cat)}</div><div class="letters-cell-answer">—</div></div>`;
    const votes = e.votes || {};
    const yesN = Object.values(votes).filter(Boolean).length, noN = Object.values(votes).length - yesN;
    const poolN = ((g.participants && g.participants.length ? g.participants : S.players.map(p => p.id))
      .filter(id => id !== pid && playerById(id))).length;
    const tieDone = yesN + noN >= poolN && yesN === noN;
    const hostDecides = !e.pending || yesN + noN === 0 || tieDone; // المضيف: تعادل/لا تصويت، أو تعديل حكم محسوم
    const canVote = e.pending && !ui.tv && !isSpectator() && pid !== me.id &&
      (!g.participants || g.participants.includes(me.id));
    return `<div class="letters-review-cell ${e.pending ? 'pending-cell' : e.accepted && (e.valid || e.decidedBy) ? '' : 'rejected'}">
      <div class="letters-review-cat">${esc(cat)}</div>
      <div class="letters-cell-answer">${e.text ? esc(e.text) : '<span class="muted">— فارغة</span>'}</div>
      ${badge(e)}${e.reason ? `<div class="muted small letters-reason">${esc(e.reason)}</div>` : ''}
      ${e.pending ? `<div class="judge-btns letters-vote-btns" role="group" aria-label="تصويت على إجابة ${esc(e.name)}">
        <button type="button" class="tool-btn ${votes[me.id] === true ? 'armed' : ''}" ${canVote ? '' : 'disabled'} onclick="MG.voteLettersEntry(${idx},true)">👍 صح <span class="num">${yesN}</span></button>
        <button type="button" class="tool-btn ${votes[me.id] === false ? 'armed' : ''}" ${canVote ? '' : 'disabled'} onclick="MG.voteLettersEntry(${idx},false)">👎 غلط <span class="num">${noN}</span></button>
      </div>${tieDone ? '<div class="muted small">تعادل — يحسمها المضيف</div>' : ''}` : ''}
      ${canEdit && e.text && hostDecides ? `<div class="judge-btns letters-edit-btns">
        <button type="button" class="tool-btn ${e.accepted && !e.pending ? 'armed' : ''}" onclick="MG.toggleLettersEntry(${idx},true)" aria-label="قبول إجابة ${esc(e.name)}">✅${e.pending ? ' صح' : ''}</button>
        <button type="button" class="tool-btn ${!e.accepted && !e.pending ? 'armed' : ''}" onclick="MG.toggleLettersEntry(${idx},false)" aria-label="رفض إجابة ${esc(e.name)}">❌${e.pending ? ' غلط' : ''}</button>
      </div>` : ''}</div>`;
  };
  return `<div class="review-head"><span>🧾 مراجعة حرف «${esc(g.letter)}»</span>${mult === 2 ? '<span class="badge amber">مضاعفة ×٢</span>' : ''}${g.revealNote ? `<span class="review-stop-note" data-letters-stop-banner role="status">${esc(g.revealNote)}</span>` : ''}</div>
    <p class="review-how">✅ معروفة · ❌ مو من الفئة · ❓ تصويت اللاعبين (المضيف عند التعادل) — فريدة <span class="num">+10</span> · مكررة <span class="num">+5</span> · مساعدة <span class="num">−10</span>${mult === 2 ? ' · تُضاعف ×٢' : ''}</p>
    ${pendingN ? `<div class="review-pending" role="status">❓ <span class="num">${pendingN}</span> إجابة بانتظار تصويت اللاعبين — تُحسم بالأغلبية للانتقال</div>` : ''}
    <div class="letters-review-cards" data-letters-review>
      ${pids.map(pid => { const p = playerById(pid) || { emoji: '🙂', name: 'لاعب' };
        return `<section class="card letters-review-card" aria-label="إجابات ${esc(p.name)}">
          <div class="letters-review-head">
            <div class="letters-review-player">${playerAvatarHtml(p, 'letters-review-avatar')}<span>${esc(p.name)}</span></div>
            <div class="letters-review-total">المجموع <b class="num">+${fmtPts((judge.delta[pid] || 0) * mult)}</b></div>
          </div>
          ${(judge.help && judge.help[pid]) ? `<div class="letters-help-deduct">💡 مساعدة ×<span class="num">${judge.help[pid].count}</span> · نقاط الإجابات <span class="num">+${judge.help[pid].raw}</span> − خصم <span class="num">${judge.help[pid].deduct}</span>${judge.help[pid].deduct < judge.help[pid].count * 10 ? ' (لا تنزل الجولة تحت الصفر)' : ''}</div>` : ''}
          <div class="letters-review-grid">${g.cats.map((_, ci) => cell(pid, ci)).join('')}</div>
        </section>`; }).join('')}
    </div>
    ${canEdit ? '<p class="review-how">✏️ للمضيف: عدّل أي حكم بأزرار صح/غلط — النقاط تتحدث فورًا</p>' : ''}
    <h3 class="section-title-sm">نقاط الجولة</h3>
    <div class="lb">${totals.map(({ p, pts }, i) => `<div class="lb-row ${i === 0 ? 'first' : ''}">
      <span class="rank num">${i + 1}</span>${playerAvatarHtml(p,'lb-avatar')}
      <span class="nm">${esc(p.name)}</span><b class="num">+${fmtPts(pts)}</b></div>`).join('')}</div>
    <h3 class="section-title-sm">لوحة الصدارة</h3>${teamsBarHtml()}${leaderboardHtml()}
    ${amAnyHost() && !ui.tv && !isSpectator() ? `<button class="btn big" style="margin-top:16px" ${pendingN ? 'disabled' : ''} onclick="MG.next()">${pendingN ? '❓ احسم إجابات المراجعة أولًا' : g.round >= g.rounds ? 'شاشة التتويج' : 'الجولة التالية'}</button>`
      : `<p class="muted center">${pendingN ? 'بانتظار تصويت اللاعبين على الإجابات المعلّمة ❓ صوّتوا فوق...' : 'بانتظار المضيف للجولة التالية...'}</p>`}`;
}
function guessRowHtml(g, x, newest) {
  return `<div class="guess-row${newest ? ' newest' : ''}"><span class="guess-who">${playerAvatarHtml(playerById(x.pid) || { emoji: x.emoji },'guess-avatar')} <b>${esc(x.name)}</b></span><span class="guess-text">${esc(x.text)}</span><span class="guess-mark" aria-label="${x.ok ? 'تخمين صحيح' : 'تخمين غير صحيح'}">${x.ok ? '✅' : '❌'}</span>${amAnyHost() && !ui.tv && !isSpectator() && g.sub === 'play' && x.pid ? `<button type="button" class="tool-btn guess-accept" onclick="MG.acceptGuess('${x.pid}',this)" data-guess-text="${esc(x.text)}">✅ قبول</button>` : ''}</div>`;
}
function guessesHtml(g, cls) {
  // v75: كل التخمينات ظاهرة (أحدثها أولًا) في قائمة تنزلق — لا إخفاء صامت بعد الثامنة
  const list = [...(g.guesses || [])].reverse();
  return `<div class="card guesses-card ${cls || ''}" data-guesses ${list.length ? '' : 'hidden'}><div class="guesses-head">💬 التخمينات <span class="num">${(g.guesses || []).length}</span></div>
    <div class="guesses-scroll">${list.map((x, i) => guessRowHtml(g, x, i === 0)).join('')}</div></div>`;
}
// v73: شريط تخمينات الرسم مساحة محجوزة دائمًا بأسطر مقروءة، أحدثها أولًا وأبرزها،
// واللوحة المرنة تنكمش بدل قصّ النص أو تداخله (سبب التشابك كان استبدال الشريط ببطاقة كاملة).
function drawPlayersHtml(g) {
  const pool = (g.participants && g.participants.length
    ? S.players.filter(p => g.participants.includes(p.id)) : S.players)
    .slice().sort((a, b) => (b.score || 0) - (a.score || 0));
  return `<div class="draw-players" aria-label="اللاعبون">
    <div class="draw-col-head">👥 اللاعبون</div>
    <div class="draw-players-scroll">${pool.map(p => {
      const isActor = p.id === g.actorId, inn = playerInSite(p);
      return `<div class="draw-player-row${isActor ? ' actor' : ''}${inn ? '' : ' out-player'}">
        ${playerAvatarHtml(p, 'draw-player-avatar')}
        <span class="draw-player-main"><span class="draw-player-name">${esc(p.name)}${p.bot ? ' 🤖' : ''}${p.id === me.id ? ' (أنت)' : ''}</span>
        <span class="draw-player-state">${isActor ? '🎨 يرسم الآن' : inn ? '💬 يخمّن' : 'برا الموقع'}</span></span>
        <b class="num draw-player-score">${fmtPts(p.score || 0)}</b></div>`;
    }).join('')}</div></div>`;
}
function drawGuessesHtml(g) {
  const all = g.guesses || [];
  const actor = playerById(g.actorId);
  return `<div class="draw-chat" data-guesses data-draw-guesses aria-live="polite" aria-label="التخمينات">
    <div class="draw-chat-scroll" data-draw-chat-scroll>
      <div class="draw-chat-system">${g.mech === 'photoguess' ? '🖼️ وش في الصورة؟ توضح شوي شوي!' : `🎨 دور <b>${actor ? esc(actor.name) : 'الرسّام'}</b> يرسم — خمّنوا وش يرسم!`}</div>
      ${all.map((x, i) => guessRowHtml(g, x, i === all.length - 1)).join('')}
      ${all.length ? '' : '<div class="guess-row guess-empty">لسا ما فيه تخمينات — اكتب أول تخمين!</div>'}
    </div></div>`;
}
function drawIconBarHtml(g) {
  const btn = (cls, onclick, label, icon) =>
    `<button type="button" class="draw-icon-btn ${cls}" onclick="${onclick}" aria-label="${label}" title="${label}">${icon}</button>`;
  return `<div class="draw-icon-bar" role="toolbar" aria-label="أدوات سريعة">
    ${btn('ic-react', 'MG.toggleReactions()', 'التفاعلات', '😂')}
    ${btn('ic-sound', 'MG.toggleMute()', ui.muted ? 'تشغيل الصوت' : 'كتم الصوت', ui.muted ? '🔇' : '🔊')}
    ${btn('ic-info', 'MG.toggleDrawInfo()', 'معلومات وتلميح', '💡')}
    ${amAnyHost() ? btn('ic-host', 'MG.toggleMore()', 'أدوات المضيف', '🛠️')
                  : btn('ic-more', 'MG.toggleMore()', 'المزيد والخروج', '⋯')}
  </div>
  ${ui.drawInfoOpen ? `<div class="draw-info-panel" role="status">
    <b>💡 كيف تلعب؟</b> الرسّام يرسم كلمته دون كتابتها، وأول تخمين صحيح يقفل الجولة ويكسب نقاط سرعة.
    ${g.wordLen ? `تلميح: الكلمة <b class="num">${g.wordLen}</b> حروف.` : ''}
    الجولة <b class="num">${g.round}</b> من <b class="num">${g.rounds}</b>${g.final ? ' · الأخيرة ×٢' : ''}.
  </div>` : ''}`;
}
function modBarHtml(g) {
  if (!amAnyHost() || ui.tv || isSpectator() || !g) return '';
  return `<div class="row mod-bar" style="justify-content:center;margin:8px 0">
    ${g.sub !== 'reveal' ? '<button type="button" class="tool-btn" onclick="MG.skipTurn()">⏭️ تجاوز دور عالق</button>' : ''}
    ${g.sub === 'reveal' && !g.approvedBy ? '<button type="button" class="tool-btn" onclick="MG.approveRound()">✅ اعتماد النتيجة</button>' : ''}
    ${g.approvedBy ? '<span class="chip">✅ معتمدة</span>' : ''}
    <button type="button" class="tool-btn" onclick="MG.resyncRoom()">🔄 إعادة مزامنة</button></div>`;
}
function nowHintHtml(g) {
  if (ui.tv || isSpectator() || !g || g.sub === 'reveal') return '';
  const mine = (g.submitted || []).includes(me.id);
  const hints = {
    majority: mine ? 'وصل جوابك ✅ — تقدر تحدّثه قبل الكشف' : 'اكتب الجواب اللي تتوقع أغلب المجلس يكتبه 🗳️',
    who: mine ? 'وصل صوتك ✅' : 'صوّت على أكثر واحد ينطبق عليه الوصف 👉',
    truthlie: mine ? 'وصل صوتك ✅' : 'اختر العبارة الكاذبة من الثلاث 🤥',
    five: mine ? 'وصلت إجابتك ✅' : 'اكتب ٣ أشياء مفصولة بفاصلة قبل ما يخلص الوقت ⏱️',
    closest: mine ? 'وصل رقمك ✅' : 'خمّن أقرب رقم للإجابة الصحيحة 🎯',
    auction: mine ? 'وصل عرضك سرًا ✅' : 'اعرض رقمًا ما يختاره غيرك — المكرر يلغى 💰',
    emoji: mine ? 'وصل تخمينك ✅' : 'وش الكلمة وراء الإيموجي؟ الأسرع يكسب أكثر 😀',
    hivemind: mine ? 'وصل جوابك سرًا ✅' : 'اكتب أول جواب يخطر ببال الكل 🧠',
    lettertrap: mine ? 'وصلت جملتك ✅' : 'جملة كاملة دون الحرف الممنوع ⛔',
    photo: g.sub === 'vote' ? 'صوّت لأفضل صورة ⭐' : (mine ? 'وصلت صورتك ✅' : 'صوّر المطلوب حولك بسرعة 📸'),
    letters: 'عبّئ الفئات بكلمات تبدأ بحرف الجولة ✍️',
    spotlie: g.sub === 'write' ? 'اكتب حقيقتين وفبركة وحدّد الفبركة سرًا 🎭' : 'صوّت على الجملة المفبركة 🎭',
    hotpotato: g.hot && g.hot.currentId === me.id ? 'العدّاد عندك! جاوب ومرّره قبل ما ينفجر 💣' : 'العدّاد يلف بين المجلس — جهّز جوابك 💣',
    draw: g.actorId === me.id ? 'ارسم كلمتك دون ما تكتبها 🎨' : 'خمّن وش يرسم صاحبك 🎨',
    photoguess: 'الصورة توضح مع الوقت — أسرع تخمين صحيح يكسب أكثر 🖼️',
    forbidden: g.actorId === me.id ? 'اشرح كلمتك دون الممنوعات 🚫' : 'خمّن الكلمة من التلميحات 🚫',
    out: g.sub === 'secret' ? 'ناقشوا بتلميحات ذكية واكشفوا اللي برا 🕵️' : g.sub === 'vote' ? 'صوّت سرًا على اللي برا السالفة 🗳️' : 'لحظة الإنقاذ 🛟',
  };
  const t = hints[g.mech];
  return t ? `<div class="now-hint" role="status">👈 ${t}</div>` : '';
}

// v69/v70 حل جذري: جولة الرسم شاشة مستقلة ملء المنطقة المرئية، لا صفحة طويلة.
// لا هيدر ولا بانر ولا أزرار مضيف ولا تفاعلات عائمة في طريق اللوحة؛
// شريط علوي واحد + لوحة مرنة + أدوات/حقل أسفل المرئي، بلا تمرير إطلاقًا.
function photoGuessSettingsHtml(where) {
  const cfg = photoGuessCfg(), cat = photoCat(cfg.cat);
  const counts = id => photoPool(id).length;
  if (!amAnyHost() || ui.tv || isSpectator())
    return `<div class="card letters-settings"><h3>🖼️ إعدادات «تحدي الصور»</h3>
      <p class="muted">الفئة: ${cat.icon} ${esc(cat.title)} · الجولات: <span class="num">${S.rounds}</span> ·
      مدة الجولة: <span class="num">${cfg.dur}</span> ثانية</p>
      <p class="muted small">صورة مقرّبة ومموّهة توضح تدريجيًا — أول تخمين صحيح يقفل الجولة، ونقاطه من ١٠ تنقص مع الوضوح حتى ٣.</p></div>`;
  return `<div class="card letters-settings"><h3>🖼️ إعدادات «تحدي الصور»</h3>
    ${roundsSegHtml(where)}
    <label class="lbl">فئة الصور</label>
    <div class="row letters-cat-chips">${(D.PHOTO_CATS || []).map(c =>
      `<button class="filter-btn ${cfg.cat === c.id ? 'sel' : ''}" ${counts(c.id) ? '' : 'disabled'}
        onclick="MG.setPhotoGuess({cat:'${c.id}'})">${c.icon} ${esc(c.title)} <span class="num">${counts(c.id)}</span></button>`).join('')}</div>
    <label class="lbl">مدة الجولة</label>
    <div class="seg">${[20,30,45].map(n => `<button class="${cfg.dur === n ? 'sel' : ''}" onclick="MG.setPhotoGuess({dur:${n}})"><span class="num">${n}</span> ثانية</button>`).join('')}</div>
    <p class="muted small">صورة حقيقية مقرّبة ومموّهة توضح مع الوقت. خمّنوا بالمحادثة — أول صحيح يقفل الجولة ونقاطه من ١٠ تنقص مع الوضوح حتى ٣، والجولة الأخيرة ×٢.</p>
  </div>`;
}
function photoGuessFrameHtml(g, tv) {
  const elapsed = Math.max(0, (g.dur || 30) - Math.max(0, ((g.endsAt || Date.now()) - (Date.now() + clockOffset)) / 1000));
  const remain = Math.max(0, ((g.endsAt || Date.now()) - (Date.now() + clockOffset)) / 1000);
  const pts = Math.max(3, Math.round(3 + remain / (g.dur || 30) * 7));
  return `<div class="pg-frame">
    ${g.photo ? `<img class="pg-img" src="${esc(g.photo.img)}?v=83" alt="صورة الجولة المموّهة" decoding="async"
      style="animation-duration:${g.dur || 30}s;animation-delay:-${elapsed.toFixed(2)}s">` : ''}
    <span class="pg-cat-badge">${g.photo ? g.photo.catIcon + ' ' + esc(g.photo.catTitle) : ''}</span>
    <span class="pg-pts-badge">الصحيح الحين: <b class="num">${pts}</b> نقاط</span>
  </div>`;
}
function photoGuessStageHtml(g) {
  const participant = !g.participants || g.participants.includes(me.id);
  const reactRow = ui.reactOpen
    ? `<div class="draw-stage-react" data-react-dock role="group" aria-label="اختر تفاعلًا">${REACTIONS.map(e =>
        `<button type="button" class="react-btn" onclick="MG.react('${e}')" aria-label="إرسال تفاعل ${e}">${e}</button>`).join('')}</div>` : '';
  const more = ui.moreOpen
    ? `<div class="draw-stage-more-backdrop" onclick="MG.toggleMore()" aria-hidden="true"></div>
       <div class="draw-stage-more" role="menu">
         <button type="button" class="tool-btn" onclick="MG.toggleMore()">✕ إغلاق</button>
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.skipTurn()">⏭️ تجاوز جولة عالقة</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.resyncRoom()">🔄 إعادة مزامنة</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.goToLobby()">🎮 الألعاب</button>' : ''}
         <button type="button" class="tool-btn" onclick="MG.toggleMute()">${ui.muted ? '🔇 الصوت مطفي' : '🔊 الصوت شغال'}</button>
         <button type="button" class="tool-btn danger" onclick="MG.leave()">🚪 مغادرة الغرفة</button>
       </div>` : '';
  const chat = `<div class="draw-chat" data-guesses data-draw-guesses aria-live="polite" aria-label="التخمينات">
    <div class="draw-chat-scroll" data-draw-chat-scroll>
      <div class="draw-chat-system">🖼️ وش في الصورة؟ توضح شوي شوي — أسرع صحيح يكسب أكثر!</div>
      ${(g.guesses || []).map((x, i) => guessRowHtml(g, x, i === (g.guesses || []).length - 1)).join('')}
      ${(g.guesses || []).length ? '' : '<div class="guess-row guess-empty">لسا ما فيه تخمينات — اكتب أول تخمين!</div>'}
    </div></div>`;
  return `<section class="pg-stage" data-photoguess-stage aria-label="تحدي الصور">
    <div class="draw-stage-top">
      <span class="draw-stage-timer">${timerHtml(g.endsAt, g.dur)}</span>
      <span class="draw-stage-round">جولة <span class="num">${g.round}</span>/<span class="num">${g.rounds}</span>${g.final ? ' ×٢' : ''}</span>
      <span class="draw-stage-word">🖼️ وش في الصورة؟</span>
      <button type="button" class="draw-stage-icon" data-react-toggle onclick="MG.toggleReactions()" aria-expanded="${!!ui.reactOpen}" aria-label="التفاعلات">😂</button>
      <button type="button" class="draw-stage-icon" onclick="MG.toggleMore()" aria-expanded="${!!ui.moreOpen}" aria-label="المزيد والخروج">⋯</button>
    </div>
    <div class="alert-slot draw-stage-alert" data-alert-slot><div class="notice" data-alert-notice role="status" ${alertState.notice ? '' : 'hidden'}>${esc(alertState.notice)}</div><div class="toast" data-alert-toast role="alert" ${alertState.toast ? '' : 'hidden'}>${esc(alertState.toast)}</div></div>
    ${photoGuessFrameHtml(g)}
    ${timerBarHtml(g)}
    ${reactRow}
    <div class="draw-columns pg-columns">
      ${drawPlayersHtml(g)}
      <div class="draw-guess-col">
        ${chat}
        <div class="draw-guess-bottom">${participant
          ? AnswerInputBar({ id: 'guess-in', placeholder: 'اكتب تخمينك', label: 'إرسال', rowCls: 'draw-stage-answer' })
          : '<div class="draw-stage-watch">👀 تتفرج هذه الجولة وتدخل من التالية</div>'}</div>
      </div>
    </div>
    ${more}
  </section>`;
}
function drawStageHtml(g) {
  const actor = playerById(g.actorId);
  const iAmActor = g.actorId === me.id;
  const participant = !g.participants || g.participants.includes(me.id);
  const wordReady = myWordReady(g);
  const center = iAmActor
    ? (wordReady ? `<span class="draw-stage-word">كلمتك: <b>${esc((priv.word || {}).word || '...')}</b></span>`
                 : '<span class="draw-stage-word">بانتظار كلمتك…</span>')
    : `<span class="draw-stage-word">الرسّام: <b>${actor ? esc(actor.name) : ''}</b>${actor ? botBadge(actor) : ''}</span>`;
  const reactRow = ui.reactOpen
    ? `<div class="draw-stage-react" data-react-dock role="group" aria-label="اختر تفاعلًا">${REACTIONS.map(e =>
        `<button type="button" class="react-btn" onclick="MG.react('${e}')" aria-label="إرسال تفاعل ${e}">${e}</button>`).join('')}</div>` : '';
  const buzzer = buzzerHtml();
  const canvas = iAmActor
    ? `<canvas class="draw" id="draw-canvas" width="640" height="480" aria-label="لوحة الرسم"></canvas>
       ${wordReady ? '' : `<div class="draw-stage-wait"><div>🎨 بانتظار وصول كلمتك السرية…</div>
         <button type="button" class="btn amber" onclick="MG.refetchWord()">🔁 إعادة جلب الكلمة</button></div>`}`
    : `<canvas class="draw" id="draw-view-canvas" width="640" height="480" aria-label="الرسمة"></canvas>
       <div class="draw-wait-hint" id="draw-wait-hint">الرسّام يرسم الحين... 🎨</div>`;
  const toolsRow = iAmActor
    ? `<div class="draw-stage-tools" role="toolbar" aria-label="أدوات الرسم">
         ${['#111827','#E11D48','#2563EB','#059669'].map(c => `<button type="button" class="color-dot ${drawState.color === c ? 'sel' : ''}" data-draw-color="${c}" style="background:${c}" onclick="MG.drawColor('${c}')" aria-label="لون القلم"></button>`).join('')}
         <button type="button" class="tool-btn" onclick="MG.drawSize()" aria-label="حجم القلم">قلم <span class="num" data-draw-size>${drawState.size}</span></button>
         <button type="button" class="tool-btn" onclick="MG.drawUndo()">↩️ تراجع</button>
         <button type="button" class="tool-btn" onclick="MG.drawClear()">🧹 مسح</button>
       </div>`
    : '';
  const guessBottom = iAmActor
    ? '<div class="draw-stage-watch">🎨 أنت الرسّام — تابع تخميناتهم هنا</div>'
    : participant
      ? AnswerInputBar({ id: 'guess-in', placeholder: 'اكتب تخمينك', label: 'إرسال', rowCls: 'draw-stage-answer' })
      : '<div class="draw-stage-watch">👀 تتفرج هذه الجولة وتدخل من التالية</div>';
  const more = ui.moreOpen
    ? `<div class="draw-stage-more-backdrop" onclick="MG.toggleMore()" aria-hidden="true"></div>
       <div class="draw-stage-more" role="menu">
         <button type="button" class="tool-btn" onclick="MG.toggleMore()">✕ إغلاق</button>
         ${buzzerToggleHtml()}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.skipTurn()">⏭️ تجاوز دور عالق</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.resyncRoom()">🔄 إعادة مزامنة</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.refetchWord()">🔁 إعادة جلب الكلمة</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.goToLobby()">🎮 الألعاب</button>' : ''}
         <button type="button" class="tool-btn" onclick="MG.toggleMute()">${ui.muted ? '🔇 الصوت مطفي' : '🔊 الصوت شغال'}</button>
         <button type="button" class="tool-btn danger" onclick="MG.leave()">🚪 مغادرة الغرفة</button>
       </div>` : '';
  return `<section class="draw-stage" data-draw-stage aria-label="خمّن الرسمة">
    <div class="draw-stage-top">
      <span class="draw-stage-timer">${timerHtml(g.endsAt, g.dur)}</span>
      <span class="draw-stage-round">جولة <span class="num">${g.round}</span>/<span class="num">${g.rounds}</span>${g.final ? ' ×٢' : ''}</span>
      ${center}
    </div>
    <div class="alert-slot draw-stage-alert" data-alert-slot><div class="notice" data-alert-notice role="status" ${alertState.notice ? '' : 'hidden'}>${esc(alertState.notice)}</div><div class="toast" data-alert-toast role="alert" ${alertState.toast ? '' : 'hidden'}>${esc(alertState.toast)}</div></div>
    <div class="draw-canvas-wrap draw-stage-canvas">${canvas}</div>
    ${timerBarHtml(g)}
    ${toolsRow ? `<div class="draw-stage-bottom">${toolsRow}</div>` : ''}
    ${reactRow}
    ${buzzer ? `<div class="draw-stage-buzzer" data-buzzer>${buzzer}</div>` : ''}
    <div class="draw-columns">
      ${drawPlayersHtml(g)}
      <div class="draw-guess-col">
        ${drawIconBarHtml(g)}
        ${drawGuessesHtml(g)}
        <div class="draw-guess-bottom">${guessBottom}</div>
      </div>
    </div>
    ${more}
  </section>`;
}
// v71: «اسم حيوان جماد» شاشة مدمجة ملء المنطقة المرئية مثل الرسم:
// شريط حرف/مؤقت صغير + فئات كلها ظاهرة + ستوب ثابت أسفل المرئي لا يغطي حقلًا.
function lettersStageHtml(g) {
  syncLettersContext();
  const mine = g.submitted.includes(me.id);
  const participant = !g.participants || g.participants.includes(me.id);
  const filled = g.cats.filter((_, i) => String(lettersLocal.values[i] || '').trim()).length;
  const locked = lettersLocal.isLocked && lettersLocal.lockedRoundId === (g.roundId || '');
  const timer = g.sub === 'draw' ? '<span class="num">🎲</span>'
    : g.cfg && g.cfg.stop && g.sub === 'play' ? countupTimerHtml(g.startedAt)
    : timerHtml(g.endsAt, g.dur);
  const reactRow = ui.reactOpen
    ? `<div class="draw-stage-react" data-react-dock role="group" aria-label="اختر تفاعلًا">${REACTIONS.map(e =>
        `<button type="button" class="react-btn" onclick="MG.react('${e}')" aria-label="إرسال تفاعل ${e}">${e}</button>`).join('')}</div>` : '';
  const banner = (g.stopRound ? lettersStopBannerText(g.stopRound)
    : locked && lettersLocal.stopBanner ? lettersStopBannerText(lettersLocal.stopBanner) : '');
  let main = '';
  if (g.sub === 'draw') {
    main = lettersReadyHtml(g);
  } else if (g.sub === 'collect') {
    main = `<div class="letters-stage-center"><div class="letter-big sm">${esc(g.letter)}</div>
      <h3>${g.collectReason === 'stop' ? 'أُقفلت الإجابات 🔒' : '⏰ انتهى الوقت!'}</h3>
      <p class="muted">جاري سحب إجابات الباقين...</p></div>`;
  } else if (!participant) {
    main = `<div class="letters-stage-center"><div style="font-size:2.4rem">👀</div>
      <h3>دخلت أثناء الجولة — تتفرج الحين</h3>
      <p class="muted">الفئات: ${g.cats.map(esc).join(' · ')}</p></div>`;
  } else {
    main = lettersLetterCardHtml(g, timer) + lettersSoloNavHtml(g, locked) +
    `<div class="letters-form letters-stage-form" data-letters-ctx="${esc(lettersLocal.ctx)}">
      ${g.cats.map((cat, i) => lettersCatCardHtml(g, cat, i, locked)).join('')}
    </div>`;
  }
  const bottom = g.sub === 'play' && participant
    ? `<div class="letters-stage-bottom">
        <div class="sent-status letters-stage-sent" data-letters-sent role="status" ${lettersLocal.sentCtx === lettersLocal.ctx ? '' : 'hidden'}>تم الإرسال ✅ إجاباتك سرية حتى التصحيح 🔒</div>
        <div class="letters-stop-reason" data-letters-stop-reason role="status">${esc(lettersStopState(g).reason)}</div>
        <div class="letters-stage-actions">
          <button type="button" class="btn amber letters-stop letters-stage-stop" id="letters-stop-btn" ${locked || (g.cfg && g.cfg.stop && !lettersStopState(g).ready) ? 'disabled' : ''} onclick="MG.submitLetters(this)">
            ${g.cfg && g.cfg.stop ? (mine ? '🛑 ستوب! تم التسليم ✅' : '🛑 ستوب!') : (mine ? '✅ تم التسليم — تحديث إجاباتي' : 'تسليم الإجابات')}</button>
          ${amAnyHost() ? '<button type="button" class="btn ghost sm letters-host-close" onclick="MG.hostCloseLetters()">🔒 إقفال المضيف</button>' : ''}
        </div>
      </div>`
    : '';
  const more = ui.moreOpen
    ? `<div class="draw-stage-more-backdrop" onclick="MG.toggleMore()" aria-hidden="true"></div>
       <div class="draw-stage-more" role="menu">
         <button type="button" class="tool-btn" onclick="MG.toggleMore()">✕ إغلاق</button>
         ${amAnyHost() && g.sub === 'play' ? '<button type="button" class="tool-btn" onclick="MG.hostCloseLetters()">🔒 إقفال وجمع الآن (مضيف)</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.skipTurn()">⏭️ تجاوز دور عالق</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.resyncRoom()">🔄 إعادة مزامنة</button>' : ''}
         ${amAnyHost() ? '<button type="button" class="tool-btn" onclick="MG.goToLobby()">🎮 الألعاب</button>' : ''}
         <button type="button" class="tool-btn" onclick="MG.toggleMute()">${ui.muted ? '🔇 الصوت مطفي' : '🔊 الصوت شغال'}</button>
         <button type="button" class="tool-btn danger" onclick="MG.leave()">🚪 مغادرة الغرفة</button>
       </div>` : '';
  return `<section class="letters-stage${g.cats.length > 5 ? ' letters-many' : ''}" data-letters-stage aria-label="اسم حيوان جماد">
    <div class="draw-stage-top letters-stage-top">
      ${g.sub === 'play' && participant ? '' : `<span class="draw-stage-timer">${timer}</span>`}
      <span class="letters-stage-letter" aria-label="حرف الجولة">${esc(g.letter || '؟')}</span>
      <span class="letters-stage-filled">عبّيت <b class="num" data-letters-filled>${filled}</b>/<span class="num">${g.cats.length}</span></span>
      <button type="button" class="draw-stage-icon" data-react-toggle onclick="MG.toggleReactions()" aria-expanded="${!!ui.reactOpen}" aria-label="التفاعلات">😂</button>
      <button type="button" class="draw-stage-icon" onclick="MG.toggleMore()" aria-expanded="${!!ui.moreOpen}" aria-label="المزيد والخروج">⋯</button>
    </div>
    ${lettersRoundProgressHtml(g)}
    ${reactRow}
    <div class="alert-slot draw-stage-alert" data-alert-slot><div class="notice" data-alert-notice role="status" ${alertState.notice ? '' : 'hidden'}>${esc(alertState.notice)}</div><div class="toast" data-alert-toast role="alert" ${alertState.toast ? '' : 'hidden'}>${esc(alertState.toast)}</div></div>
    ${banner ? `<div class="letters-stop-banner letters-stage-banner" data-letters-stop-banner role="status">${esc(banner)}</div>` : ''}
    ${main}
    <div class="letters-stage-status" data-letters-status>${lettersStatusHtml()}</div>
    ${bottom}
    ${more}
  </section>`;
}
function gameHtml() {
  const g = S.game; if (!g) return '';
  const head = `<div class="row game-head" style="justify-content:space-between">
    <h2>${esc(g.title)}</h2>
    <span class="row"><span class="chip">الجولة <span class="num">${g.round}</span> من <span class="num">${g.rounds}</span>${g.final ? ' <span class="badge amber">الأخيرة ×٢</span>' : ''}</span>
    ${FAST_MECHS.includes(g.mech) && g.sub !== 'reveal' ? buzzerToggleHtml() : ''}</span></div>`;
  if (g.mech === 'letters' && g.sub === 'reveal') return head + modBarHtml(g) + lettersReviewHtml(g);
  if (g.mech === 'lettertrap' && g.sub === 'reveal') return head + modBarHtml(g) + letterTrapRevealHtml(g);
  if (g.mech === 'hotpotato' && g.sub === 'reveal') return head + modBarHtml(g) + hotRevealHtml(g);
  if (g.mech === 'hivemind' && g.sub === 'reveal') return head + modBarHtml(g) + hiveRevealHtml(g);
  if (g.sub === 'reveal') return head + modBarHtml(g) + revealHtml(g);
  if (g.mech === 'draw' && !ui.tv && !isSpectator()) return drawStageHtml(g);
  if (g.mech === 'photoguess' && g.sub === 'play' && !ui.tv && !isSpectator()) return photoGuessStageHtml(g);
  if (g.mech === 'letters' && g.sub !== 'reveal' && !ui.tv && !isSpectator()) return lettersStageHtml(g);
  const timer = g.mech === 'spotlie' && g.sub === 'turn-reveal' ? ''
    : g.mech === 'letters' && g.sub === 'draw' ? ''
    : g.mech === 'letters' && g.cfg && g.cfg.stop && g.sub === 'play' ? countupTimerHtml(g.startedAt)
    : timerHtml(g.endsAt, g.dur);
  if (ui.tv) {
    let stage = '';
    if (g.mech === 'out' && g.sub === 'secret')
      stage = `<div class="prompt">🕵️ برا السالفة — الفئة: ${esc(g.category || '')}</div><p class="muted center">ناقشوا واسألوا بعضكم… البطاقات السرية على جوالات اللاعبين فقط 🔒</p>`;
    else if (g.mech === 'out' && g.sub === 'rescue')
      stage = `<div class="prompt">🛟 انكشف اللي برا السالفة ويحاول يخمّن الكلمة من جواله…</div>`;
    else if (g.mech === 'draw')
      stage = `<div class="prompt">🎨 خمّنوا الرسمة!</div><div class="draw-canvas-wrap tv-draw"><canvas class="draw" id="draw-view-canvas" width="640" height="480" aria-label="الرسمة"></canvas><div class="draw-wait-hint" id="draw-wait-hint">الرسّام يرسم الحين… 🎨</div></div>
        ${timerBarHtml(g)}
        <div class="draw-columns tv-draw-columns">${drawPlayersHtml(g)}<div class="draw-guess-col">${drawGuessesHtml(g)}</div></div>`;
    else if (g.mech === 'photoguess')
      stage = `<div class="prompt">🖼️ وش في الصورة؟ خمّنوا من جوالاتكم!</div>
        ${photoGuessFrameHtml(g, true)}
        ${timerBarHtml(g)}
        <div class="draw-columns tv-draw-columns">${drawPlayersHtml(g)}<div class="draw-guess-col">${drawGuessesHtml(g)}</div></div>`;
    else if (g.mech === 'forbidden')
      stage = `<div class="prompt">🚫 خمّنوا الكلمة من التلميحات</div>
        <div class="card"><h3>التلميحات</h3><div data-clues>${(g.clues || []).length ? g.clues.map(c => `<div class="chip" style="margin:3px">${esc(c)}</div>`).join('') : '<span class="muted">لسا ما وصل تلميح</span>'}</div></div>
        ${guessesHtml(g)}`;
    else if (g.mech === 'photo' && g.sub === 'vote')
      stage = `<div class="prompt">📸 صوّتوا لأفضل صورة من جوالاتكم ⭐</div>
        <div class="photos">${(g.photos || []).map(ph => { const p = playerById(ph.pid);
          return `<div class="photo-card"><img src="${esc(ph.img)}" alt="" decoding="async" loading="lazy"><div class="cap">صورة سرية 🤫</div></div>`; }).join('')}</div>`;
    else if (g.mech === 'letters') {
      if (g.sub === 'draw')
        stage = lettersRoundProgressHtml(g) + `<div class="card center letters-draw">${lettersReadyHtml(g)}</div>`;
      else if (g.sub === 'collect') {
        const stopper = g.stopBy ? playerById(g.stopBy) : null;
        stage = `${g.stopRound ? `<div class="letters-stop-banner" data-letters-stop-banner role="status">${esc(lettersStopBannerText(g.stopRound))}</div>` : ''}<div class="card center"><div class="letter-big sm">${esc(g.letter)}</div>
          <h3>${g.collectReason === 'stop' ? 'أُقفلت الإجابات 🔒' : '⏰ انتهى الوقت!'}</h3>
          <p class="muted">جاري سحب إجابات الباقين...</p>
          <div class="row letters-status" data-letters-status>${lettersStatusHtml()}</div></div>`;
      } else
        stage = `${lettersLocal.stopBanner && lettersLocal.lockedRoundId === (g.roundId || '') ? `<div class="letters-stop-banner" data-letters-stop-banner role="status">${esc(lettersStopBannerText(lettersLocal.stopBanner))}</div>` : ''}
          ${lettersRoundProgressHtml(g)}
          ${lettersLetterCardHtml(g, '')}
          <p class="muted center">${g.cats.map(esc).join(' · ')}</p>
          <div class="row letters-status tv-status" data-letters-status>${lettersStatusHtml()}</div>`;
    }
    else if (g.mech === 'lettertrap')
      stage = `<div class="prompt">⛔ ${esc(g.prompt)}</div>
        <div class="card center"><div class="muted">الحرف الممنوع</div><div class="letter-big trap-letter">«${esc(g.bannedLetter)}»</div>
        <p class="muted">جملة كاملة دون هذا الحرف — الإجابات سرية على الجوالات حتى الكشف 🔒</p></div>`;
    else if (g.mech === 'spotlie' && g.sub === 'write') {
      const domain = spotDomain(g.domain);
      stage = `<div class="prompt">🎭 المعلومة الكاذبة — ${esc(domain.title)}</div>
        <div class="card center"><p style="font-size:1.4rem;font-weight:700">${esc(domain.hint)}</p>
        <p class="muted">كل لاعب يكتب حقيقتين وفبركة سرًا من جواله — لا شيء يظهر هنا قبل دور صاحبه 🔒</p></div>
        <div class="row letters-status tv-status" data-spot-status>${spotStatusHtml()}</div>`;
    }
    else if (g.mech === 'spotlie' && g.sub === 'vote')
      stage = spotOptionsHtml(g, null) +
        `<div class="row letters-status tv-status" data-spot-status>${spotStatusHtml()}</div>
         <p class="muted center">التصويت سري من الجوالات — الأصوات والفبركة لا تظهر حتى الكشف 🔒</p>`;
    else if (g.mech === 'spotlie' && g.sub === 'turn-reveal')
      stage = spotTurnRevealHtml(g);
    else if (g.mech === 'hotpotato') {
      const cur = playerById(g.hot && g.hot.currentId);
      stage = `<div class="prompt">💣 ${esc(g.prompt)}</div>
        ${g.sub === 'boom' ? hotBoomHtml(g) : `<div class="card center hot-turn"><div class="muted">العدّاد عند</div>
          <div class="hot-current">${cur ? playerAvatarHtml(cur,'hot-avatar') + ' ' + esc(cur.name) : '—'}</div>
          <p class="muted">جاوب من جوالك ومرر العدّاد قبل ما ينفجر 💣</p></div>`}
        <div class="row letters-status tv-status" data-hot-status>${hotStatusHtml(g)}</div>` + hotAnswersHtml(g);
    }
    else if (g.mech === 'hivemind')
      stage = `<div class="prompt">🧠 ${esc(g.prompt)}</div>
        <div class="card center"><p style="font-size:1.4rem;font-weight:700">فئة ${esc(g.catTitle || '')} — اكتب أول جواب يخطر ببال الكل</p>
        <p class="muted">الإجابات سرية على الجوالات ولا تظهر هنا قبل إغلاق الجولة 🔒</p></div>
        <div class="row letters-status tv-status" data-hive-status>${hiveStatusHtml(g)}</div>`;
    else if (g.mech === 'truthlie')
      stage = `<div class="prompt">🤥 أي عبارة هي الكذبة؟</div>${g.options.map(o => `<div class="card center" style="font-size:1.3rem;font-weight:700">${esc(o)}</div>`).join('')}`;
    else if (g.mech === 'who' || (g.mech === 'out' && g.sub === 'vote'))
      stage = `<div class="prompt">${esc(g.mech === 'who' ? g.prompt : '🗳️ مين اللي برا السالفة؟ صوّتوا بسرية من جوالاتكم')}</div>`;
    else
      stage = `<div class="prompt">${esc(g.prompt || '')}</div>`;
    return head + timer + (FAST_MECHS.includes(g.mech) ? buzzerWrapHtml() : '') + stage +
      (g.sub === 'turn-reveal' ? '' : submittedNote(g)) +
      `<p class="muted center">📱 التحكم من جوالات اللاعبين — هذه شاشة العرض</p>`;
  }
  const mine = g.submitted.includes(me.id);
  const notParticipant = g.participants && !g.participants.includes(me.id) && !isSpectator();
  const draftKey = g.id + ':' + g.round + ':' + g.sub;
  if (ui.draftKey !== draftKey) { ui.draftKey = draftKey; ui.draft = ''; }
  let body = '';
  if (notParticipant && !['lettertrap','spotlie','hotpotato','hivemind'].includes(g.mech)) {
    body = `<div class="prompt">${esc(g.prompt || g.title || '')}</div>
      <div class="card center"><div style="font-size:2.6rem">👀</div>
      <h3>دخلت أثناء الجولة — تتفرج الحين</h3>
      <p class="muted">تدخل اللعب من الجولة التالية بنفس الغرفة، والإجابات والأسرار ما تظهر قبل الكشف 🔒</p></div>
      ${submittedNote(g)}`;
    return head + timer + nowHintHtml(g) + modBarHtml(g) + body;
  }
  if (notParticipant && ['lettertrap','spotlie','hotpotato','hivemind'].includes(g.mech) && g.sub !== 'turn-reveal') {
    body = g.mech === 'hotpotato'
      ? hotPlayHtml(g) + '<p class="muted center">تتفرج هذه الجولة وتدخل من التالية 👀</p>'
      : g.mech === 'hivemind'
      ? `<div class="prompt">🧠 ${esc(g.prompt)}</div><div class="card center"><p class="muted">اللاعبون يكتبون سرًا — تتفرج هذه الجولة وتدخل من التالية، والإجابات لا تظهر قبل الإغلاق 🔒</p></div>
         <div class="row letters-status" data-hive-status>${hiveStatusHtml(g)}</div>${submittedNote(g)}`
      : g.mech === 'lettertrap'
      ? `<div class="prompt">⛔ ${esc(g.prompt)}</div><div class="card center"><div class="muted">الحرف الممنوع</div>
         <div class="letter-big trap-letter">«${esc(g.bannedLetter)}»</div><p class="muted">تتفرج هذه الجولة وتدخل من التالية 👀</p></div>${submittedNote(g)}`
      : g.sub === 'write'
        ? `<div class="card center"><div style="font-size:2.6rem">🎭</div><h3>اللاعبون يكتبون حقيقتين وفبركة سرًا</h3>
           <p class="muted">تتفرج هذه الجولة وتدخل من التالية — الجمل لا تظهر قبل دور صاحبها 🔒</p></div>
           <div class="row letters-status" data-spot-status>${spotStatusHtml()}</div>${submittedNote(g)}`
        : spotOptionsHtml(g, null) + `<div class="row letters-status" data-spot-status>${spotStatusHtml()}</div>${submittedNote(g)}`;
  } else if (g.mech === 'hotpotato') {
    body = hotPlayHtml(g);
  } else if (g.mech === 'hivemind') {
    body = `<div class="prompt">🧠 ${esc(g.prompt)}</div>
      <div class="card center"><b>فئة ${esc(g.catTitle || '')}</b>
        <p class="muted small">اكتب أول جواب يخطر ببال أغلب المجلس، سرًا. التطابق ٣ نقاط لكل عضو وأكبر مجموعة +١، والفردية صفر.</p></div>
      ${AnswerInputBar({ id: 'ans-in', big: true,
          placeholder: mine ? 'وصلت إجابتك سرًا — تقدر تحدّثها قبل الإغلاق' : 'أول جواب يخطر ببال الكل…',
          label: mine ? 'تحديث الإجابة 🔒' : 'إرسال الإجابة سرًا 🔒' })}
      <div class="row letters-status" data-hive-status>${hiveStatusHtml(g)}</div>
      ${submittedNote(g)}`;
  } else if (g.mech === 'lettertrap') {
    body = `<div class="prompt">⛔ ${esc(g.prompt)}</div>
      <div class="card center trap-head"><div class="muted">الحرف الممنوع</div>
        <div class="letter-big trap-letter">«${esc(g.bannedLetter)}»</div>
        <p class="muted small">اكتب جملة كاملة (٣ كلمات على الأقل) دون هذا الحرف بأي صورة. السليم ٣ نقاط، وإن زلّ لاعب أخذ كل سليم نقطة إضافية.</p></div>
      ${AnswerInputBar({ id: 'ans-in', big: true,
          placeholder: mine ? 'وصلت جملتك — تقدر تحدّثها قبل الكشف' : 'اكتب جملة كاملة دون الحرف الممنوع…',
          label: mine ? 'تحديث الجملة 🔒' : 'إرسال الجملة 🔒' })}
      ${submittedNote(g)}`;
  } else if (g.mech === 'spotlie' && g.sub === 'write') {
    body = spotWriteHtml(g);
  } else if (g.mech === 'spotlie' && g.sub === 'vote') {
    const owner = playerById(g.spot && g.spot.ownerId);
    body = spotOptionsHtml(g, null) +
      (g.spot && g.spot.ownerId === me.id
        ? '<p class="center muted">هذه جملك — البقية يصوتون سرًا، وأنت ما تصوت على نفسك 🎭</p>'
        : mine ? '<p class="center" data-vote-done>✅ وصل تصويتك سرًا</p>'
        : `<p class="muted center">صوّت على فبركة ${owner ? esc(owner.name) : 'صاحب الدور'} — صوتك مخفي حتى الكشف 🔒</p>`) +
      `<div class="row letters-status" data-spot-status>${spotStatusHtml()}</div>` + submittedNote(g);
  } else if (g.mech === 'spotlie' && g.sub === 'turn-reveal') {
    body = spotTurnRevealHtml(g);
  } else if (g.mech === 'letters') {
    body = lettersPlayHtml(g);
  } else if (g.mech === 'majority' || g.mech === 'five' || g.mech === 'closest' || g.mech === 'auction' || g.mech === 'emoji') {
    const ph = g.mech === 'majority' ? 'اكتب كلمة أو كلمتين' : g.mech === 'five' ? 'اكتب ٣ أشياء مفصولة بفاصلة' :
      g.mech === 'emoji' ? 'وش الكلمة؟' : 'اكتب الرقم';
    const type = (g.mech === 'closest' || g.mech === 'auction') ? 'number' : 'text';
    body = `<div class="prompt">${esc(g.prompt)}</div>
      ${AnswerInputBar({ id: 'ans-in', type, big: true,
          placeholder: mine ? 'وصلت إجابتك — تقدر تحدّثها قبل الكشف' : ph,
          label: mine ? 'تحديث الإجابة 🔒' : 'إرسال الإجابة 🔒' })}
      ${submittedNote(g)}`;
  } else if (g.mech === 'who' || (g.mech === 'out' && g.sub === 'vote')) {
    body = `<div class="prompt">${esc(g.mech === 'who' ? g.prompt : 'مين اللي برا السالفة؟ صوّتوا بسرية')}</div>
      <div class="vote-grid">${S.players.filter(p => !g.participants || g.participants.includes(p.id)).map(p =>
        `<button class="vote-btn ${mine ? 'sel' : ''}" ${mine || p.id === me.id ? 'disabled' : ''} onclick="MG.vote('${p.id}',this)">
          ${playerAvatarHtml(p,'em vote-avatar')}${esc(p.name)}${botBadge(p)}
          <span class="vote-status" data-vote-status="${p.id}">${g.submitted.includes(p.id) ? 'صوّت ✅' : 'ينتظر ⏳'}</span></button>`).join('')}</div>
      <p class="center" data-vote-done ${mine ? '' : 'hidden'}>✅ وصل تصويتك</p>${submittedNote(g)}`;
  } else if (g.mech === 'truthlie') {
    body = `<div class="prompt">أي عبارة هي الكذبة؟ 🤥</div>
      <div style="display:flex;flex-direction:column;gap:12px">${g.options.map((o, i) =>
        `<button class="vote-btn" ${mine ? 'disabled' : ''} onclick="MG.vote(${i},this)">${esc(o)}</button>`).join('')}</div>
      <p class="center" data-vote-done ${mine ? '' : 'hidden'}>✅ وصل تصويتك</p>${submittedNote(g)}`;
  } else if (g.mech === 'out' && g.sub === 'secret') {
    const card = priv.card;
    body = card ? (card.out
      ? `<div class="secret out"><div style="font-size:3rem">🕵️</div><div class="word">أنت برا السالفة!</div>
         <p>الفئة: ${esc(card.cat)} — اسمع النقاش وحاول تندمج دون ما تنكشف</p></div>`
      : `<div class="secret"><div class="muted">الكلمة السرية (${esc(card.cat)})</div><div class="word">${esc(card.word)}</div>
         <p>ناقشوا بتلميحات ذكية واكشفوا مين برا السالفة</p></div>`)
      : `<div class="card center">جارٍ إرسال بطاقتك السرية... نطلبها تلقائيًا
         <div style="margin-top:10px"><button type="button" class="btn amber" onclick="MG.refetchCard()">🔁 إعادة جلب بطاقتي</button></div></div>`;
    if (isHost) body += `<p class="center muted">وصلت البطاقات: ${(g.cardAcks || []).length + 1} من ${g.participants ? g.participants.length : S.players.length} 📩</p>`;
    if (g.chat && g.chat.length) body += `<div class="card bot-chat" aria-label="نقاش المجلس"><h3>💬 نقاش المجلس</h3>${g.chat.map(m =>
      `<div class="bot-chat-row"><b>${esc(m.emoji)} ${esc(m.name)}:</b> ${esc(m.text)}</div>`).join('')}</div>`;
    body += `<p class="muted center">وقت النقاش — بعدها التصويت السري</p>
      ${amAnyHost() ? '<button class="btn big amber" onclick="MG.outVoteNow()">🗳️ بدء التصويت الآن</button>' : ''}`;
  } else if (g.mech === 'out' && g.sub === 'rescue') {
    const rescue = priv.rescue;
    body = rescue
      ? `<div class="prompt">انكشفت! خمّن الكلمة السرية لتنقذ نفسك 🛟</div>
         <div class="vote-grid">${rescue.options.map(o =>
           `<button class="vote-btn" onclick="MG.rescue('${esc(o)}',this)">${esc(o)}</button>`).join('')}</div>`
      : `<div class="card center"><div style="font-size:2.6rem">🛟</div><h3>انكشف اللي برا السالفة!</h3>
         <p class="muted">يحاول الحين يخمّن الكلمة من الخيارات...</p>
         <button type="button" class="btn amber" onclick="MG.refetchCard()">🔁 إعادة جلب بطاقتي</button></div>`;
  } else if (g.mech === 'photo' && g.sub === 'play') {
    body = `<div class="prompt">📸 ${esc(g.prompt)}</div>
      ${mine ? `<div class="card center">✅ وصلت صورتك — بانتظار البقية</div>` :
      `<label class="btn big blue" style="display:flex">📷 صوّر أو ارفع صورة
         <input type="file" accept="image/*" capture="environment" hidden onchange="MG.photoUpload(this)"></label>`}
      ${submittedNote(g)}`;
  } else if (g.mech === 'photo' && g.sub === 'vote') {
    body = `<div class="prompt">صوّت لأفضل صورة ⭐</div>
      <div class="photos">${(g.photos || []).map(ph => {
        const p = playerById(ph.pid);
        return `<button class="photo-card" ${mine || ph.pid === me.id ? 'disabled' : ''} onclick="MG.vote('${ph.pid}',this)">
          <img src="${esc(ph.img)}" alt="" decoding="async" loading="lazy"><div class="cap">${ph.pid === me.id ? 'صورتك' : 'صورة سرية 🤫'}</div></button>`; }).join('')}</div>
      <p class="center" data-vote-done ${mine ? '' : 'hidden'}>✅ وصل تصويتك</p>${submittedNote(g)}`;
  } else if (g.mech === 'draw' || g.mech === 'forbidden') {
    const actor = playerById(g.actorId);
    const iAmActor = g.actorId === me.id;
    const isDraw = g.mech === 'draw';
    const wordReady = myWordReady(g);
    const refetchBtn = (amAnyHost() && !ui.tv && !isSpectator())
      ? ' <button type="button" class="tool-btn" onclick="MG.refetchWord()">🔁 إعادة جلب الكلمة</button>' +
        (iAmActor || g.wordAck ? ' <span class="chip">وصلت الكلمة ✅</span>' : ' <span class="chip">بانتظار وصول الكلمة 📩</span>') : '';
    body = `<div class="${isDraw ? 'draw-info' : ''}"><div class="prompt ${isDraw ? 'draw-prompt' : ''}">${esc(g.prompt)}</div>
      <p class="center muted ${isDraw ? 'draw-actor' : ''}">${isDraw ? 'الرسّام' : 'الشارح'}: ${actor ? actor.emoji + ' ' + esc(actor.name) : ''}${refetchBtn}</p></div>`;
    const wordWait = `<div class="card center" data-word-wait><div style="font-size:2.4rem">${isDraw ? '🎨' : '💬'}</div>
      <h3>بانتظار وصول كلمتك السرية...</h3>
      <p class="muted">${isDraw ? 'الكانفاس مقفل حتى توصلك الكلمة' : 'ما تقدر تعطي تلميحات حتى توصلك الكلمة والممنوعات'} — نطلبها تلقائيًا</p>
      <button type="button" class="btn amber" onclick="MG.refetchWord()">🔁 إعادة جلب الكلمة</button></div>`;
    if (isDraw) {
      body += iAmActor && !wordReady ? wordWait
        : iAmActor
        ? `<div class="secret draw-secret"><span class="muted">كلمتك:</span> <b>${esc((priv.word || {}).word || '...')}</b></div>
           <div class="draw-tools">
             ${['#111827','#E11D48','#2563EB','#059669'].map(c => `<button class="color-dot ${drawState.color === c ? 'sel' : ''}" data-draw-color="${c}" style="background:${c}" onclick="MG.drawColor('${c}')" aria-label="لون القلم"></button>`).join('')}
             <button class="tool-btn" onclick="MG.drawSize()">حجم القلم: <span class="num" data-draw-size>${drawState.size}</span></button>
             <button class="tool-btn" onclick="MG.drawUndo()">↩️ تراجع</button>
             <button class="tool-btn" onclick="MG.drawClear()">🧹 مسح</button>
           </div>
           <div class="draw-canvas-wrap"><canvas class="draw" id="draw-canvas" width="640" height="480"></canvas></div>`
        : `<div class="draw-canvas-wrap"><canvas class="draw" id="draw-view-canvas" width="640" height="480" aria-label="الرسمة"></canvas><div class="draw-wait-hint" id="draw-wait-hint">الرسّام يرسم الحين... 🎨</div></div>`;
    } else {
      if (iAmActor && !wordReady) body += wordWait;
      else if (iAmActor) {
        const w = priv.word || {};
        body += `<div class="secret" style="padding:14px"><span class="muted">كلمتك:</span> <b style="font-size:1.6rem">${esc(w.word || '...')}</b>
          <div class="muted">الممنوعات: ${(w.forb || []).map(esc).join('، ')}</div></div>
          <div style="margin-top:12px">${AnswerInputBar({ id: 'clue-in', placeholder: 'اكتب تلميحًا دون الممنوعات', label: 'إرسال التلميح' })}</div>
          ${priv['clue-error'] ? `<p style="color:var(--red)">${esc(priv['clue-error'].msg)}</p>` : ''}`;
      }
      body += `<div class="card"><h3>التلميحات</h3><div data-clues>${(g.clues || []).length ? g.clues.map(c => `<div class="chip" style="margin:3px">${esc(c)}</div>`).join('') : '<span class="muted">لسا ما وصل تلميح</span>'}</div></div>`;
    }
    const guessesBlock = guessesHtml(g, isDraw ? 'draw-guesses' : '');
    const guessRow = !iAmActor ? AnswerInputBar({ id: 'guess-in', placeholder: 'اكتب تخمينك', label: 'تخمين',
          rowCls: isDraw ? 'draw-answer' : '' }) : '';
    // في «خمّن الرسمة» التخمينات شريط مضغوط فوق حقل الإجابة الملتصق أسفل الشاشة
    body += isDraw ? guessesBlock + guessRow : guessRow + guessesBlock;
  }
  if (g.mech === 'draw')
    return `<div class="draw-layout"><div class="draw-top">${head}${timer}${nowHintHtml(g)}${modBarHtml(g)}${buzzerWrapHtml()}</div><div class="draw-body">${body}</div></div>`;
  return head + timer + nowHintHtml(g) + modBarHtml(g) + (FAST_MECHS.includes(g.mech) ? buzzerWrapHtml() : '') +
    (notParticipant && !['lettertrap','spotlie','hotpotato','hivemind'].includes(g.mech) ? '<div class="card center">👀 دخلت أثناء الجولة — تتفرج الحين وتدخل من الجولة التالية</div>' : '') + body;
}
function revealHtml(g) {
  const r = g.reveal || { rows: [], mult: 1 };
  const drawFinal = g.mech === 'draw'
    ? `<div class="draw-canvas-wrap reveal-draw"><canvas class="draw" id="draw-view-canvas" width="640" height="480" aria-label="الرسمة النهائية"></canvas></div>`
    : g.mech === 'photoguess' && g.photo
    ? `<img class="pg-reveal-img" src="${esc(g.photo.img)}?v=83" alt="الصورة كاملة واضحة" decoding="async">` : '';
  const maxCount = Math.max(1, ...r.rows.map(x => x.count || 0));
  return `<div class="review-head"><span>النتيجة 🎉</span>${r.mult === 2 ? '<span class="badge amber">مضاعفة ×٢</span>' : ''}${g.revealNote ? `<span class="review-stop-note">${esc(g.revealNote)}</span>` : ''}</div>${drawFinal}
    <div class="card">${r.rows.map((row, ri) => `<div class="result-row reveal-row" style="animation-delay:${Math.min(ri, 8) * 90}ms">
      ${row.img ? `<img src="${esc(row.img)}" style="width:74px;height:56px;object-fit:cover;border-radius:8px" alt="" decoding="async" loading="lazy">` : ''}
      <div style="flex:1"><b>${esc(row.label)}</b>${row.detail ? `<div class="muted small">${esc(row.detail)}</div>` : ''}
      ${row.count != null ? `<div class="bar"><div style="width:${row.pct != null ? row.pct : Math.round(row.count / maxCount * 100)}%"></div></div>` : ''}</div>
      ${row.pct != null ? `<b class="num">${row.pct}٪</b>` : ''}
      ${row.pts ? `<span class="badge">+<span class="num">${fmtPts(row.pts * r.mult)}</span></span>` : ''}
    </div>`).join('') || '<p class="muted center">ما وصلت إجابات هذه الجولة</p>'}</div>
    <h3 class="section-title-sm">لوحة الصدارة</h3>${teamsBarHtml()}${leaderboardHtml()}
    ${amAnyHost() ? `<button class="btn review-next" style="margin-top:12px" onclick="MG.next()">${g.round >= g.rounds ? 'شاشة التتويج' : 'الجولة التالية'}</button>`
      : '<p class="muted center">بانتظار المضيف للجولة التالية...</p>'}`;
}
// ---------- v81: تحدي فريقين + معرض آخر الليلة + أفضل رسمة + بلاغ ----------
// نقاط الفريق تُشتق من مجاميع الأعضاء في السجل القائم (لا سجل ثانٍ ولا حساب
// عند الضيف): المضيف يبث مجاميع الأعضاء، وكل شاشة تجمع أعضاء فريقها فقط.
// تصويت أفضل رسمة للمتعة فقط ولا يدخل سجل النقاط ولا مجموع البطولة أبدًا.
const TEAM_DEFS = [
  { name: 'الصقور', emoji: '🦅', cls: 'team-a' },
  { name: 'التمور', emoji: '🌴', cls: 'team-b' },
];
function ensureExtras() {
  if (!S) return;
  if (!S.teams || typeof S.teams !== 'object') S.teams = { enabled: false, assign: {} };
  if (!S.teams.assign || typeof S.teams.assign !== 'object') S.teams.assign = {};
  if (!Array.isArray(S.gallery)) S.gallery = [];
  if (S.bestDraw === undefined) S.bestDraw = null;
}
const teamOf = pid => { ensureExtras(); return S.teams.assign[pid] === 1 ? 1 : 0; };
const teamMembers = t => (S ? S.players.filter(p => teamOf(p.id) === t) : []);
function teamScores() {
  return [0, 1].map(t => Math.round(teamMembers(t)
    .reduce((sum, p) => sum + (Number(p.score) || 0), 0) * 10000) / 10000);
}
function balanceTeams() {
  ensureExtras();
  // توزيع ثعباني حسب النقاط الحالية: الأقوى يقابله الأضعف، والكمبيوتر يتوزع
  // على الفريقين مثل البشر تمامًا.
  const sorted = [...S.players].sort((a, b) => (b.score - a.score) || String(a.id).localeCompare(String(b.id)));
  const order = [0, 1, 1, 0];
  S.teams.assign = {};
  sorted.forEach((p, i) => { S.teams.assign[p.id] = order[i % 4]; });
}
function teamBadgeHtml(pid) {
  ensureExtras();
  if (!S.teams.enabled) return '';
  const t = teamOf(pid);
  return ` <span class="badge team-badge ${TEAM_DEFS[t].cls}">${TEAM_DEFS[t].emoji} ${TEAM_DEFS[t].name}</span>`;
}
function teamsBarHtml() {
  ensureExtras();
  if (!S.teams.enabled) return '';
  const sc = teamScores();
  const lead = sc[0] === sc[1] ? 'تعادل 🤝' : 'المتصدر ' + TEAM_DEFS[sc[0] > sc[1] ? 0 : 1].emoji + ' ' + TEAM_DEFS[sc[0] > sc[1] ? 0 : 1].name;
  return `<div class="teams-bar" data-teams-bar role="status" aria-label="نتيجة الفريقين">
    ${[0, 1].map(t => `<div class="teams-bar-side ${TEAM_DEFS[t].cls} ${sc[t] > sc[1 - t] ? 'leading' : ''}">
      <span class="teams-bar-name">${TEAM_DEFS[t].emoji} ${TEAM_DEFS[t].name}</span>
      <b class="num teams-bar-score">${fmtPts(sc[t])}</b>
      <span class="muted small"><span class="num">${teamMembers(t).length}</span> لاعب</span></div>`).join('<span class="teams-bar-vs" aria-hidden="true">×</span>')}
    <span class="teams-bar-lead">${lead}</span></div>`;
}
function teamsCardHtml() {
  ensureExtras();
  const host = amAnyHost() && !isSpectator();
  if (!S.teams.enabled && !host) return '';
  if (!S.teams.enabled) return `<section class="card teams-card" aria-label="تحدي فريقين">
    <div class="teams-head"><h2>⚔️ تحدي فريقين</h2>
    <button type="button" class="btn sm violet" onclick="MG.teamsToggle()">فعّل الفريقين</button></div>
    <p class="muted small" style="margin:6px 0 0">ينقسم المجلس فريقين متوازنين، ونقاط الفريق مجموع نقاط أعضائه — النقاط الفردية تبقى كما هي.</p></section>`;
  const sc = teamScores();
  return `<section class="card teams-card" aria-label="تحدي فريقين">
    <div class="teams-head"><h2>⚔️ تحدي فريقين</h2>
      ${host ? `<span class="teams-head-btns"><button type="button" class="tool-btn" onclick="MG.teamsBalance()">⚖️ موازنة تلقائية</button>
      <button type="button" class="tool-btn" onclick="MG.teamsToggle()">إيقاف</button></span>` : ''}</div>
    ${teamsBarHtml()}
    <div class="teams-cols">${[0, 1].map(t => `<div class="teams-col ${TEAM_DEFS[t].cls}">
      <h3>${TEAM_DEFS[t].emoji} ${TEAM_DEFS[t].name} · <span class="num">${fmtPts(sc[t])}</span></h3>
      ${teamMembers(t).map(p => `<div class="teams-member">${playerAvatarHtml(p, 'teams-avatar')}
        <span class="teams-member-name">${esc(p.name)}${botBadge(p)}</span>
        <b class="num">${fmtPts(p.score)}</b>
        ${host ? `<button type="button" class="tool-btn teams-switch" onclick="MG.teamSwitch('${p.id}')" aria-label="نقل ${esc(p.name)} للفريق الثاني">⇄</button>` : ''}
      </div>`).join('') || '<p class="muted small">لا أحد بعد</p>'}
    </div>`).join('')}</div></section>`;
}
function teamsPodiumHtml() {
  ensureExtras();
  if (!S.teams.enabled) return '';
  const sc = teamScores();
  const win = sc[0] === sc[1] ? null : (sc[0] > sc[1] ? 0 : 1);
  return `<div class="card center teams-podium" data-teams-podium>
    <h2 style="margin:0 0 6px">${win == null ? '🤝 تعادل الفريقين!' : '🏆 الفريق الفائز: ' + TEAM_DEFS[win].emoji + ' ' + TEAM_DEFS[win].name}</h2>
    ${teamsBarHtml()}</div>`;
}
// --- معرض آخر الليلة: يُلتقط عند المضيف لحظة اعتماد نقاط الجولة من
// applyScores وحده (قيد جديد فقط)، فلا تكرار مع إعادة البث/الاستئناف،
// ولا يدخله إلا ما ظهر للكل أصلًا عند الكشف (لا كلمات/إجابات سرية).
function slimStrokes(strokes) {
  return (strokes || []).slice(0, 60).map(st => {
    let p = Array.isArray(st.p) ? st.p : [];
    if (p.length > 800) { // تخفيف: نقطة من كل خطوتين حتى لا يثقل البث
      const out = [];
      for (let i = 0; i + 1 < p.length; i += 4) out.push(p[i], p[i + 1]);
      if (p.length >= 2) out.push(p[p.length - 2], p[p.length - 1]);
      p = out;
    }
    return { i: st.i, c: st.c || '#111827', s: st.s || 5, p };
  }).filter(st => st.p.length >= 4);
}
function captureGalleryEntry(entryId, applied) {
  if (!isHost || !S || !S.game) return;
  ensureExtras();
  if (S.gallery.some(e => e.id === entryId)) return;
  const g = S.game;
  const top = Object.entries(applied || {}).filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([pid, pts]) => { const p = playerById(pid);
      return { pid, name: p ? p.name : 'لاعب', emoji: p ? p.emoji : '🙂', pts }; });
  const entry = { id: entryId, gameId: g.id, title: g.title || '', mech: g.mech || '',
    round: g.round || 1, rounds: g.rounds || 1, at: Date.now(), top };
  if (g.mech === 'draw') {
    const store = H && H.drawSync && H.drawSync.key === (g.drawKey || '') ? H.drawSync : null;
    const strokes = slimStrokes(store ? store.strokes : []);
    const drawer = playerById(g.actorId);
    entry.kind = 'draw';
    entry.drawerId = g.actorId || '';
    entry.drawerName = drawer ? drawer.name : 'لاعب';
    entry.drawerEmoji = drawer ? drawer.emoji : '🎨';
    entry.word = (H && H.secret && H.secret.word) || '';
    entry.strokes = strokes;
    entry.img = store && store.img && store.img.length < 160000 ? store.img : '';
    if (!strokes.length && !entry.img) entry.kind = 'result';
  } else if (g.mech === 'photo') {
    entry.kind = 'photos';
    entry.photos = (g.photoOrder || Object.keys(H.answers || {})).slice(0, 6)
      .filter(pid => H.answers && typeof H.answers[pid] === 'string' && H.answers[pid].length < 180000)
      .map(pid => { const p = playerById(pid);
        return { pid, name: p ? p.name : 'لاعب', img: H.answers[pid] }; });
    if (!entry.photos.length) entry.kind = 'result';
  } else if (g.mech === 'photoguess' && g.photo) {
    entry.kind = 'photo';
    entry.img = g.photo.img || '';
    entry.word = (H && H.secret && H.secret.answer) || '';
  } else entry.kind = 'result';
  S.gallery.push(entry);
  // سقف الجلسة: آخر ٣٠ قيدًا، والرسمات آخر ١٢ حتى لا يثقل البث الكامل
  const draws = S.gallery.filter(e => e.kind === 'draw');
  if (draws.length > 12) {
    const drop = new Set(draws.slice(0, draws.length - 12).map(e => e.id));
    S.gallery = S.gallery.filter(e => !drop.has(e.id));
  }
  if (S.gallery.length > 30) S.gallery = S.gallery.slice(S.gallery.length - 30);
}
const galleryDrawings = () => { ensureExtras(); return S.gallery.filter(e => e.kind === 'draw'); };
function bestDrawCounts() {
  const counts = {};
  const bd = S && S.bestDraw;
  if (bd && bd.votes) Object.values(bd.votes).forEach(id => { counts[id] = (counts[id] || 0) + 1; });
  return counts;
}
function bestDrawEligible() {
  const draws = galleryDrawings();
  return S.players.filter(p => p.online !== false && draws.some(d => d.drawerId !== p.id));
}
function bestDrawMaybeClose() {
  const bd = S && S.bestDraw;
  if (!bd || !bd.open) return false;
  const eligible = bestDrawEligible();
  if (eligible.length && eligible.every(p => bd.votes && bd.votes[p.id])) {
    bestDrawFinish();
    return true;
  }
  return false;
}
function bestDrawFinish() {
  const bd = S.bestDraw; if (!bd) return;
  const counts = bestDrawCounts();
  const max = Math.max(0, ...Object.values(counts));
  bd.open = false; bd.done = true; bd.closedAt = Date.now();
  bd.winnerIds = max > 0 ? galleryDrawings().filter(d => counts[d.id] === max).map(d => d.id) : [];
  fx('win');
}
function bestDrawOpenAction(from) {
  ensureExtras();
  if (!isAnyHostId(from)) return;
  if (galleryDrawings().length < 2) {
    if (from !== me.id) sendPriv(from, 'card-msg', { msg: 'نحتاج رسمتين على الأقل لتصويت أفضل رسمة 🎨' });
    else toast('نحتاج رسمتين على الأقل لتصويت أفضل رسمة 🎨');
    return;
  }
  S.bestDraw = { id: uid(), open: true, done: false, votes: {}, winnerIds: [], openedAt: Date.now() };
  pushState(); scheduleHostSync(true);
}
function bestDrawCloseAction(from) {
  if (!isAnyHostId(from) || !S.bestDraw || !S.bestDraw.open) return;
  bestDrawFinish();
  pushState(); scheduleHostSync(true);
}
function bestDrawVoteAction(from, data) {
  ensureExtras();
  const bd = S.bestDraw;
  if (!bd || !bd.open || !playerById(from)) return;
  const entry = galleryDrawings().find(d => d.id === data.entryId);
  if (!entry || entry.drawerId === from) return; // لا تصويت لرسمة النفس
  bd.votes = bd.votes || {};
  bd.votes[from] = entry.id;
  if (!bestDrawMaybeClose()) pushState();
  else { pushState(); scheduleHostSync(true); }
}
function bestDrawBotTick() {
  if (!isHost || !S || !S.bestDraw || !S.bestDraw.open) return;
  const bd = S.bestDraw;
  const draws = galleryDrawings();
  botPlayers().forEach((bot, i) => {
    if (bd.votes && bd.votes[bot.id]) return;
    if (Date.now() - (bd.openedAt || 0) < 1500 + i * 1300) return; // تأخير بشري متدرج
    const opts = draws.filter(d => d.drawerId !== bot.id);
    if (!opts.length) return;
    // يميل للرسمة الأوضح (ضربات أكثر) مع عشوائية خفيفة
    const pick = [...opts].sort((a, b) =>
      ((b.strokes || []).length + Math.random() * 4) - ((a.strokes || []).length + Math.random() * 4))[0];
    bestDrawVoteAction(bot.id, { entryId: pick.id });
  });
  bestDrawMaybeClose();
}
function bestDrawWinners() {
  ensureExtras();
  const bd = S.bestDraw;
  if (!bd || !bd.done || !(bd.winnerIds || []).length) return [];
  return galleryDrawings().filter(d => bd.winnerIds.includes(d.id));
}
function bestDrawBannerHtml() {
  const wins = bestDrawWinners();
  if (!wins.length) return '';
  const counts = bestDrawCounts();
  return `<div class="card center bestdraw-banner" data-bestdraw-banner>
    <h2 style="margin:0 0 4px">🎨 أجمل رسمة في الليلة</h2>
    ${wins.map(w => `<div class="bestdraw-win"><canvas class="gallery-canvas" width="640" height="480"
      data-gallery-canvas="${esc(w.id)}" aria-label="رسمة ${esc(w.drawerName)}"></canvas>
      <div><b>${esc(w.drawerEmoji)} ${esc(w.drawerName)}</b>${w.word ? ` · «${esc(w.word)}»` : ''}
      <span class="badge amber"><span class="num">${counts[w.id] || 0}</span> صوت</span></div></div>`).join('')}
    <p class="muted small" style="margin:6px 0 0">تصويت للمتعة فقط — ما يغيّر نقاط البطولة.</p></div>`;
}
function galleryEntryHtml(e) {
  const top = (e.top || []).map(t =>
    `<span class="chip gallery-top">${esc(t.emoji)} ${esc(t.name)} <b class="num">+${fmtPts(t.pts)}</b></span>`).join('');
  let media = '';
  if (e.kind === 'draw') media = `<canvas class="gallery-canvas" width="640" height="480"
      data-gallery-canvas="${esc(e.id)}" aria-label="رسمة ${esc(e.drawerName || '')}"></canvas>
    <div class="gallery-cap">🎨 ${esc(e.drawerEmoji || '')} ${esc(e.drawerName || '')}${e.word ? ` · «${esc(e.word)}»` : ''}</div>`;
  else if (e.kind === 'photos') media = `<div class="gallery-photos">${(e.photos || []).map(ph =>
    `<figure><img src="${esc(ph.img)}" alt="صورة ${esc(ph.name)}" loading="lazy" decoding="async">
     <figcaption>${esc(ph.name)}</figcaption></figure>`).join('')}</div>`;
  else if (e.kind === 'photo' && e.img) media = `<img class="gallery-photo" src="${esc(e.img)}?v=83" alt="صورة الجولة" loading="lazy" decoding="async">
    ${e.word ? `<div class="gallery-cap">📸 ${esc(e.word)}</div>` : ''}`;
  return `<article class="gallery-item">
    <div class="gallery-item-head"><b>${esc(e.title)}</b>
      <span class="badge">جولة <span class="num">${e.round}</span> من <span class="num">${e.rounds}</span></span></div>
    ${media}
    ${top ? `<div class="gallery-tops">${top}</div>` : '<p class="muted small" style="margin:6px 0 0">بلا نقاط هذه الجولة</p>'}
  </article>`;
}
function bestDrawVoteHtml() {
  ensureExtras();
  const draws = galleryDrawings();
  if (draws.length < 2) return draws.length
    ? '<p class="muted center small">🎨 رسمة واحدة في المعرض — تصويت «أفضل رسمة» يفتح بعد رسمة ثانية.</p>' : '';
  const bd = S.bestDraw;
  const counts = bestDrawCounts();
  const myVote = bd && bd.votes ? bd.votes[me.id] : '';
  const votedN = bd && bd.votes ? Object.keys(bd.votes).length : 0;
  const eligibleN = bestDrawEligible().length;
  const head = !bd || (!bd.open && !bd.done)
    ? `<div class="gallery-vote-head"><h3>🎨 تصويت أفضل رسمة</h3>
       ${amAnyHost() && !isSpectator() ? '<button type="button" class="btn sm violet" onclick="MG.bestDrawOpen()">افتح التصويت</button>'
         : '<span class="muted small">المضيف يفتح التصويت</span>'}</div>
       <p class="muted small">للمتعة فقط — ما يغيّر نقاط البطولة، ولا أحد يصوّت لرسمة نفسه.</p>`
    : bd.open
    ? `<div class="gallery-vote-head"><h3>🎨 صوّت لأفضل رسمة</h3>
       <span class="badge amber">صوّت <span class="num">${votedN}</span> من <span class="num">${eligibleN}</span></span>
       ${amAnyHost() && !isSpectator() ? '<button type="button" class="tool-btn" onclick="MG.bestDrawClose()">إنهاء وإعلان</button>' : ''}</div>
       <p class="muted small">${myVote ? 'وصل صوتك ✅ تقدر تغيّره قبل الإعلان' : 'اختر رسمة غير رسمتك'} — الأصوات مخفية حتى الإعلان.</p>`
    : `<div class="gallery-vote-head"><h3>🎨 أجمل رسمة في الليلة</h3>
       ${amAnyHost() && !isSpectator() ? '<button type="button" class="tool-btn" onclick="MG.bestDrawOpen()">تصويت جديد</button>' : ''}</div>`;
  const cards = draws.map(d => {
    const mine = d.drawerId === me.id;
    const win = bd && bd.done && (bd.winnerIds || []).includes(d.id);
    return `<div class="gallery-vote-card ${win ? 'win' : ''} ${myVote === d.id ? 'picked' : ''}">
      <canvas class="gallery-canvas" width="640" height="480" data-gallery-canvas="${esc(d.id)}"
        aria-label="رسمة ${esc(d.drawerName)}"></canvas>
      <div class="gallery-cap">${esc(d.drawerEmoji)} ${esc(d.drawerName)}${d.word ? ` · «${esc(d.word)}»` : ''}
        ${bd && bd.done ? `<span class="badge ${win ? 'amber' : ''}"><span class="num">${counts[d.id] || 0}</span> صوت</span>` : ''}</div>
      ${bd && bd.open && !isSpectator()
        ? `<button type="button" class="btn sm ${myVote === d.id ? 'green' : 'ghost'} gallery-vote-btn"
            ${mine ? 'disabled' : ''} onclick="MG.bestDrawVote('${esc(d.id)}')">
            ${mine ? 'رسّمتك 🎨' : (myVote === d.id ? 'صوتك هنا ✅' : 'صوّت لها ❤️')}</button>` : ''}
    </div>`;
  }).join('');
  return `<section class="gallery-vote" aria-label="تصويت أفضل رسمة">${head}
    <div class="gallery-vote-grid">${cards}</div></section>`;
}
function gallerySheetHtml() {
  ensureExtras();
  const items = [...S.gallery].reverse();
  return `<div class="sheet-back" onclick="if(event.target===this)MG.closeGallery()">
   <div class="sheet gallery-sheet" role="dialog" aria-label="معرض آخر الليلة">
    <div class="gallery-head"><h2>🖼️ معرض آخر الليلة</h2>
      <button type="button" class="tool-btn" onclick="MG.closeGallery()" aria-label="إغلاق المعرض">✕</button></div>
    ${teamsBarHtml()}
    ${bestDrawVoteHtml()}
    ${items.length ? `<div class="gallery-list">${items.map(galleryEntryHtml).join('')}</div>`
      : '<p class="muted center">لسا ما فيه جولات منتهية في هذه الجلسة — العبوا جولة وترجعون تلقونها هنا 🎲</p>'}
    <div class="gallery-share">
      <button type="button" class="btn green" onclick="MG.shareGalleryWhats()">💬 مشاركة واتساب</button>
      <button type="button" class="btn violet" onclick="MG.shareGalleryImage()">📤 مشاركة صورة/نص</button>
      <button type="button" class="btn ghost" onclick="MG.copyGallerySummary()">📋 نسخ الملخص</button>
    </div>
    <p class="muted small center">الملخص فيه الفائز وأجمل رسمة ورابط الموقع فقط — بلا كود غرفة ولا أسرار.</p>
   </div></div>`;
}
function paintGalleryCanvases() {
  if (!S) return;
  ensureExtras();
  document.querySelectorAll('[data-gallery-canvas]').forEach(cv => {
    const entry = S.gallery.find(e => e.id === cv.dataset.galleryCanvas);
    if (!entry) return;
    const key = entry.id + ':' + (entry.strokes || []).length + ':' + (entry.img ? entry.img.length : 0);
    if (cv._mgGalleryKey === key) return;
    cv._mgGalleryKey = key;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
    const strokes = (entry.strokes || []).map(expandStroke);
    if (strokes.length) paintStrokes(ctx, strokes, cv.width, cv.height);
    else if (entry.img) {
      const im = new Image();
      im.onload = () => { if (cv._mgGalleryKey === key) ctx.drawImage(im, 0, 0, cv.width, cv.height); };
      im.src = entry.img;
    }
  });
}
function galleryShareText() {
  ensureExtras();
  const sorted = [...S.players].sort((a, b) => b.score - a.score);
  const champ = sorted[0];
  const lines = ['🖼️ *معرض آخر الليلة — ألعاب المجلس*'];
  if (champ && champ.score > 0) lines.push(`🏆 المتصدر: ${champ.emoji} ${champ.name} (${fmtPts(champ.score)} نقطة)`);
  if (S.teams.enabled) {
    const sc = teamScores();
    lines.push(`⚔️ الفريقان: ${TEAM_DEFS[0].emoji} ${TEAM_DEFS[0].name} ${fmtPts(sc[0])} × ${fmtPts(sc[1])} ${TEAM_DEFS[1].emoji} ${TEAM_DEFS[1].name}`);
  }
  const wins = bestDrawWinners();
  if (wins.length) lines.push('🎨 أجمل رسمة: ' + wins.map(w =>
    `${w.drawerEmoji} ${w.drawerName}${w.word ? ' («' + w.word + '»)' : ''}`).join('، '));
  lines.push(`🎲 جولات الليلة: ${S.gallery.length}`);
  lines.push('', 'العبوا معنا: ' + location.origin + location.pathname);
  return lines.join('\n');
}
async function shareGalleryImageFile() {
  const wins = bestDrawWinners();
  const entry = wins[0] || galleryDrawings().slice(-1)[0];
  const text = galleryShareText();
  try {
    if (entry && navigator.share && navigator.canShare) {
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 640, 480);
      paintStrokes(ctx, (entry.strokes || []).map(expandStroke), 640, 480);
      const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
      if (blob) {
        const file = new File([blob], 'majlis-best-drawing.png', { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], text, title: 'ألعاب المجلس' });
          return;
        }
      }
    }
    if (navigator.share) { await navigator.share({ text, title: 'ألعاب المجلس' }); return; }
    throw new Error('no-share');
  } catch (e) {
    if (e && e.name === 'AbortError') return; // ألغاها المستخدم بنفسه
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  }
}
// --- بلّغ عن مشكلة: نص جاهز بلا أي أسرار (لا كود غرفة/أسماء/إجابات/بريد) ---
function reportGameOptions() {
  const titles = [...new Set((D.GAMES || []).map(g => g.title))];
  return ['غير محددة', 'اللوبي/الدخول', ...titles, 'سين جيم'];
}
function reportText() {
  const desc = String(ui.reportText || '').trim().slice(0, 600);
  const game = ui.reportGame || (S && S.game ? S.game.title : (S && S.phase === 'board' ? 'سين جيم' : 'غير محددة'));
  const ua = String(navigator.userAgent || '').slice(0, 140);
  return ['🛟 بلاغ مشكلة — ألعاب المجلس',
    'اللعبة/المكان: ' + game,
    'الوصف: ' + (desc || '(اكتب وصف المشكلة)'),
    'النسخة: ' + APP_VERSION,
    'الشاشة: ' + window.innerWidth + '×' + window.innerHeight,
    'المتصفح: ' + ua].join('\n');
}
function reportSheetHtml() {
  const cur = ui.reportGame || (S && S.game ? S.game.title : '');
  return `<div class="sheet-back" onclick="if(event.target===this)MG.closeReport()">
   <div class="sheet report-sheet" role="dialog" aria-label="بلّغ عن مشكلة">
    <div class="gallery-head"><h2>🛟 بلّغ عن مشكلة</h2>
      <button type="button" class="tool-btn" onclick="MG.closeReport()" aria-label="إغلاق البلاغ">✕</button></div>
    <label class="lbl" for="report-game">اللعبة أو المكان</label>
    <select class="field" id="report-game" onchange="MG.reportGameInput(this.value)">
      ${reportGameOptions().map(t => `<option value="${esc(t)}" ${t === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}
    </select>
    <label class="lbl" for="report-text" style="margin-top:12px">وش صار؟</label>
    <textarea class="field report-text" id="report-text" rows="4" maxlength="600"
      placeholder="مثال: زر البدء ما يضغط، أو الرسمة مختفية ورا الكيبورد"
      oninput="MG.reportInput(this.value)">${esc(ui.reportText || '')}</textarea>
    <p class="muted small">النص الجاهز فيه النسخة (${APP_VERSION}) ومقاس الشاشة والمتصفح فقط —
      بلا كود غرفة، بلا أسماء لاعبين، بلا إجابات أو كلمات سرية، بلا بريد.</p>
    <div class="gallery-share">
      <button type="button" class="btn" onclick="MG.copyReport()">📋 نسخ البلاغ</button>
      <button type="button" class="btn green" onclick="MG.shareReportWhats()">💬 إرسال واتساب</button>
    </div>
   </div></div>`;
}
function podiumHtml(isBoard) {
  let top, lines, title;
  const titles = computeTitles(isBoard);
  const titleOf = key => (titles[key] || []).join(' · ');
  if (isBoard && S.board) {
    const teams = [...S.board.teams].sort((a, b) => b.score - a.score);
    title = 'نتيجة سين جيم';
    top = teams.slice(0, 3).map(t => ({ emoji: t.emoji, name: t.name, score: t.score, titles: titleOf(t.name) }));
    lines = teams.map(t => { const r = teams.filter(x => x.score > t.score).length; return `${['🥇','🥈','🥉'][r] || '▫️'} ${t.emoji} ${t.name}: ${fmtPts(t.score)} نقطة${titleOf(t.name) ? ' — ' + titleOf(t.name) : ''}`; });
  } else {
    const sorted = [...S.players].sort((a, b) => b.score - a.score);
    title = 'نتيجة ألعاب المجلس';
    top = sorted.slice(0, 3).map(p => ({ emoji: p.emoji, avatar: p.avatar, name: p.name, score: p.score, titles: titleOf(p.id) }));
    lines = sorted.map(p => { const r = sorted.filter(x => x.score > p.score).length; return `${['🥇','🥈','🥉'][r] || '▫️'} ${p.emoji} ${p.name}: ${fmtPts(p.score)} نقطة${titleOf(p.id) ? ' — ' + titleOf(p.id) : ''}`; });
  }
  const most = mostPlayedGame();
  if (most) lines.push(`🎲 أكثر لعبة انلعبت: ${most.title} (${most.count} ${most.count === 1 ? 'مرة' : 'مرات'})`);
  ui._summary = { title, lines };
  const allTitles = Object.entries(titles).filter(([, v]) => v.length);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  const cls = top.length > 1 ? ['p2','p1','p3'] : ['p1'];
  const medals = top.length > 1 ? ['🥈','🥇','🥉'] : ['🥇'];
  return `<h1 class="center podium-title">🏆 التتويج</h1>${isBoard ? '' : teamsPodiumHtml()}${isBoard ? '' : bestDrawBannerHtml()}
    <div class="podium">${order.map((t, i) => `<div class="pod ${cls[i]}">
      <div class="medal">${medals[i]}</div>${playerAvatarHtml(t,'em pod-avatar')}
      <div><b>${esc(t.name)}</b></div><div class="num" style="font-size:1.4rem;font-weight:800">${fmtPts(t.score)}</div>
      ${t.titles ? `<div class="small" style="color:var(--amber);font-weight:700">${esc(t.titles)}</div>` : ''}</div>`).join('')}</div>
    ${allTitles.length ? `<div class="card"><h3>ألقاب الختام</h3>${allTitles.map(([key, v]) => {
      const who = isBoard ? key : ((playerById(key) || {}).emoji || '') + ' ' + ((playerById(key) || {}).name || 'لاعب');
      return `<div class="result-row"><b>${esc(who)}</b><span style="color:var(--amber);font-weight:700">${esc(v.join(' · '))}</span></div>`; }).join('')}</div>` : ''}
    ${most ? `<p class="muted center">🎲 أكثر لعبة انلعبت في الجلسة: <b>${esc(most.title)}</b> (<span class="num">${most.count}</span>)</p>` : ''}
    ${isBoard && S.board ? `<div class="lb">${[...S.board.teams].sort((a,b)=>b.score-a.score).map(t=>`<div class="lb-row"><span style="font-size:1.4rem">${t.emoji}</span><span class="nm">${esc(t.name)}</span><b class="num">${fmtPts(t.score)}</b></div>`).join('')}</div>` : leaderboardHtml() + scoreDetailHtml()}
    ${!isBoard && S.tournament && S.tournament.active ? tournamentHtml(false) : ''}
    <div class="end-actions">
      ${amAnyHost() && !isSpectator() ? `<button class="btn green end-primary" onclick="MG.rematch()">🔁 العبوها مرة ثانية</button>
      <button class="btn violet" onclick="MG.randomStart()">🎡 لعبة عشوائية</button>` : ''}
      ${isSpectator() ? '<div class="card center end-note">📺 شاشة عرض فقط — الملخص عند المضيف واللاعبين</div>' : `<button class="btn amber" onclick="MG.copySummaryStored()">📋 نسخ ملخص الواتساب</button>
      <button class="btn violet" onclick="MG.openGallery()">🖼️ معرض آخر الليلة</button>
      <button class="btn green" onclick="MG.shareGalleryWhats()">💬 مشاركة المعرض واتساب</button>`}
      ${amAnyHost() ? `<button class="btn" onclick="MG.backToLobby()">${S.tournament && S.tournament.active ? 'اللعبة التالية في البطولة' : '🎮 اختيار لعبة أخرى'}</button>`
        : '<div class="card center end-note">المضيف يختار اللعبة التالية — خلكم في الغرفة 🎉</div>'}
    </div>`;
}
const CAT_FALLBACK = 'images/category-fallback.svg';
function catImgHtml(cat, idx = 99) {
  const eager = idx < 6; // أول ٦ ظاهرة تُحمّل فورًا، والباقي كسول
  return `<img src="${esc(cat.image || CAT_FALLBACK)}" alt="" data-cat-id="${esc(cat.id)}"
    loading="${eager ? 'eager' : 'lazy'}" decoding="async"${eager ? ' fetchpriority="high"' : ''}
    onerror="this.onerror=null;this.src='${CAT_FALLBACK}'">`;
}
function shownCats() {
  return allCats().filter(c =>
    (!ui.familyMode || KID_CATS.includes(c.id) || c.custom) &&
    (ui.season === 'all' || c.custom || (SEASON_CATS[ui.season] || []).includes(c.id)) &&
    (ui.catFilter === 'all' || c.group === ui.catFilter) &&
    (!ui.catSearch || norm(c.title).includes(norm(ui.catSearch))));
}
function catGridHtml(shown) {
  const cfg = ui.boardCfg;
  return shown.map((cat, ci) => {
    const idx = cfg.cats.indexOf(cat.id);
    return `<button class="cat-card ${idx >= 0 ? 'sel' : ''}" data-cat-card="${cat.id}" onclick="MG.toggleCat('${cat.id}')">
      ${idx >= 0 ? `<span class="order num">${idx + 1}</span>` : ''}${cat.custom ? '<div class="fallback">✍️</div>' : catImgHtml(cat, ci)}
      <div class="ct">${cat.emoji} ${esc(cat.title)} ${cat.custom ? '<span class="badge violet">حزمة خاصة</span>' : ''}</div></button>`; }).join('') ||
      '<p class="muted">ما لقينا تصنيف بهذا الاسم</p>';
}
// بحث/فلترة التصنيفات: شبكة فقط، حقل البحث لا يُلمس ولا تُعاد الشاشة كاملة
function refreshCatGrid() {
  const grid = document.querySelector('[data-cat-grid]');
  if (!grid || !ui.boardCfg) { render(); return; }
  const keep = new Map();
  grid.querySelectorAll('img[data-cat-id]').forEach(im => { if (im.complete && im.naturalWidth > 0) keep.set(im.dataset.catId, im); });
  grid.innerHTML = catGridHtml(shownCats());
  grid.querySelectorAll('img[data-cat-id]').forEach(im => {
    const old = keep.get(im.dataset.catId);
    if (old && old !== im && old.getAttribute('src') === im.getAttribute('src')) im.replaceWith(old);
  });
  const sel = document.querySelector('[data-selected-cats]');
  if (sel) sel.innerHTML = 'المختار: <span class="num">' + ui.boardCfg.cats.length + '</span> من <span class="num">6</span> ' +
    ui.boardCfg.cats.map((id, i) => '<span class="chip" style="margin:2px"><span class="num">' + (i + 1) + '</span> ' + esc(catById(id).title) + '</span>').join('');
  updateBoardStart();
}
// حالة زر بدء سين جيم: يبقى ظاهرًا مثبّتًا دائمًا، ومعطّلًا مع سبب قصير عند النقص
function boardStartReason(cfg) {
  if (!cfg) return '';
  if (cfg.cats.length !== 6) return 'اختر 6 تصنيفات — اخترت ' + cfg.cats.length + ' من 6';
  if (cfg.names.slice(0, cfg.teamCount).some(n => !(n || '').trim())) return 'اكتب أسماء الفرق كلها';
  return '';
}
function updateBoardStart() {
  const start = document.querySelector('[data-board-start]');
  if (!start || !ui.boardCfg) return;
  const reason = boardStartReason(ui.boardCfg);
  start.disabled = !!reason;
  const note = document.querySelector('[data-board-start-reason]');
  if (note) { note.textContent = reason; note.hidden = !reason; }
}
function boardSetupHtml() {
  if (!isHost) return `<div class="card center"><div style="font-size:3rem">🏆</div><h2>المضيف يجهّز لوحة الأسئلة</h2>
    <div class="waiting"><span class="dot"></span> بانتظار انضمام بقية المجلس...</div></div>`;
  const cfg = ui.boardCfg;
  const groups = [['all','الكل'],['sports','كورة'],['family','عائلي'],['culture','ثقافة'],['tech','ألعاب وتقنية'],['custom','حزمتي الخاصة']];
  const shown = shownCats();
  return `<h1>إعداد سين جيم</h1>
  <div class="card"><h3>الفرق</h3>
    <div class="seg">${[2,3,4,5,6].map(n => `<button class="${cfg.teamCount === n ? 'sel' : ''}" onclick="MG.boardTeamCount(${n})"><span class="num">${n}</span> فرق</button>`).join('')}</div>
    ${cfg.names.slice(0, cfg.teamCount).map((n, i) => `<label class="lbl">${TEAM_EMOJI[i]} اسم الفريق ${i + 1}</label>
      <input class="field" value="${esc(n)}" maxlength="18" oninput="MG.boardTeamName(${i},this.value)">`).join('')}
    <div class="row" style="margin-top:12px">
      <button class="tool-btn" onclick="MG.boardSuggestNames()">اقتراحات جاهزة</button>
      <button class="tool-btn" onclick="MG.boardPlayerNames()">أسماء اللاعبين</button>
    </div></div>
  <div class="row" style="justify-content:space-between"><h2>اختر ٦ تصنيفات</h2>
    <span class="badge amber">28 تصنيفًا متاحًا</span></div>
  <div class="row">
    <button class="filter-btn ${ui.familyMode ? 'sel' : ''}" onclick="MG.toggleFamilyMode()">👨‍👩‍👧 عائلي / صغار ${ui.familyMode ? '✓' : ''}</button>
    <button class="filter-btn" style="border-color:var(--violet)" onclick="MG.openCustom()">أضف سؤالك الخاص</button>
  </div>
  ${ui.familyMode ? '<p class="muted small">فلتر العائلة/الصغار مفعّل: تظهر فقط التصنيفات المناسبة لكل الأعمار وحزمك الخاصة</p>' : ''}
  <p class="muted" data-selected-cats>المختار: <span class="num">${cfg.cats.length}</span> من <span class="num">6</span>
      ${cfg.cats.map((id, i) => `<span class="chip" style="margin:2px"><span class="num">${i + 1}</span> ${esc(catById(id).title)}</span>`).join('')}</p>
  <div class="filters no-scrollbar" aria-label="فلتر موسمي">${SEASONS.map(([k, t]) =>
    `<button class="filter-btn ${ui.season === k ? 'sel' : ''}" onclick="MG.setSeason('${k}')">${t}</button>`).join('')}</div>
  ${ui.season !== 'all' ? '<p class="muted small">الفلتر الموسمي يعرض التصنيفات المناسبة للموسم وحزمك الخاصة</p>' : ''}
  <input class="field" id="cat-search" enterkeyhint="search" autocomplete="off" placeholder="🔍 ابحث عن تصنيف" value="${esc(ui.catSearch)}" oninput="MG.catSearch(this.value)">
  <div class="filters">${groups.map(([k, t]) => {
    const count = k === 'all' ? allCats().length : allCats().filter(c => c.group === k).length;
    return `<button class="filter-btn ${ui.catFilter === k ? 'sel' : ''}" onclick="MG.catFilter('${k}')">${t} <span class="num">${count}</span></button>`; }).join('')}</div>
  <div class="cat-grid" data-cat-grid>${catGridHtml(shown)}</div>
  <div class="card pb36 scroll-mb36"><h3>قيم النقاط</h3>
    <div class="grid2" style="grid-template-columns:1fr 1fr 1fr">
      ${cfg.values.map((v, i) => `<input class="field num" type="number" value="${v}" onchange="MG.boardValue(${i},this.value)">`).join('')}
    </div>
    <p class="muted">الصفوف: <span class="num">${cfg.values[0]} · ${cfg.values[1]} · ${cfg.values[2]}</span> (كل قيمة صفان)</p>
    <label class="lbl">مؤقت السؤال (ثانية)</label>
    <div class="seg">${[30,45,60].map(n => `<button class="${cfg.timer === n ? 'sel' : ''}" onclick="MG.boardTimer(${n})"><span class="num">${n}</span></button>`).join('')}</div>
  </div>
  <div class="bottom-bar board-start-bar"><div class="bottom-bar-in board-start-in">
    <div class="board-start-row">
      <button class="btn ghost board-back-btn" onclick="MG.backToLobby()">رجوع</button>
      <button class="btn big" data-board-start ${boardStartReason(cfg) ? 'disabled' : ''} onclick="MG.startBoard()">▶ ابدأ سين جيم</button>
    </div>
    <div class="center small board-start-reason" data-board-start-reason ${boardStartReason(cfg) ? '' : 'hidden'}>${esc(boardStartReason(cfg))}</div>
  </div></div>`;
}
function boardHtml() {
  const b = S.board; if (!b) return '';
  const turnTeam = b.teams[b.turn];
  let html = `<div class="row" style="justify-content:space-between">
    <h2>لوحة الأسئلة</h2>
    <span class="chip" style="font-size:1.05rem">دور ${turnTeam.emoji} <b>${esc(turnTeam.name)}</b></span>
    ${isHost && !ui.tv ? `<span class="row">
      ${buzzerToggleHtml()}
      <button class="tool-btn" ${b.canUndo ? '' : 'disabled'} onclick="MG.boardAct('undo')">↩️ تراجع عن آخر خانة</button>
      <button class="tool-btn" onclick="MG.boardAct('end-board')">إنهاء الجولة</button></span>` : ''}
  </div>`;
  html += buzzerWrapHtml();
  if (b.open) html += boardQuestionHtml(b);
  else {
    html += `<div class="board-scroll"><div class="board ${ui.tv ? 'tv' : ''}">
      ${b.cats.map((catId, ci) => { const cat = catById(catId);
        return `<div class="bhead">${cat.image ? catImgHtml(cat, ci) : `<div class="fallback">${cat.emoji}</div>`}<span>${esc(cat.title)}</span></div>`; }).join('')}
      ${[0,1,2,3,4,5].map(row => b.cats.map(catId => {
        const cell = b.cells.find(c => c.cat === catId && c.row === row);
        const tier = 'v' + (Math.floor(row / 2) + 1); // صفان لكل قيمة: 100 أزرق، 300 ذهبي، 500 بنفسجي
        if (cell.used) return `<button class="cell used ${tier}" disabled aria-label="خانة مستخدمة">${cell.winner === 'x' || cell.winner == null ? '×' : b.teams[cell.winner].emoji}</button>`;
        return `<button class="cell ${tier}" ${amAnyHost() ? '' : 'disabled'} aria-label="خانة ${cell.value} نقطة" onclick="MG.openCell('${catId}',${row})"><span class="num">${cell.value}</span></button>`;
      }).join('')).join('')}
    </div></div>
    ${amAnyHost() ? '<p class="muted center">اضغط خانة لفتح سؤالها</p>' : '<p class="muted center">المضيف يختار الخانة — جهزوا إجاباتكم من الجوالات</p>'}`;
  }
  html += `<div class="teams pb28">${b.teams.map((t, i) => `<div class="team ${i === b.turn ? 'turn' : ''}">
    <div class="tn">${t.emoji} ${esc(t.name)}${t.bot ? ' <span class="bot-badge">🤖 كمبيوتر</span>' : ''} ${b.bannedTeam === i ? '<span class="badge" style="background:#3A1520;color:#FF8A94">محروم 🚫</span>' : ''}
      ${t.doubleArmed ? '<span class="badge amber">مضاعفة ×٢ مفعّلة</span>' : ''}</div>
    <div class="tp">${fmtPts(t.score)}</div>
    ${isHost && !ui.tv ? `<div class="tools">
      <button class="tool-btn num" onclick="MG.boardAdjust(${i},100)">100+</button>
      <button class="tool-btn num" onclick="MG.boardAdjust(${i},-100)">100-</button>
      <button class="tool-btn ${t.doubleArmed ? 'armed' : ''}" ${t.doubleUsed ? 'disabled' : ''} onclick="MG.boardTool('arm-double',${i})">مضاعفة <span class="num">×٢</span></button>
      <button class="tool-btn" ${t.banUsed ? 'disabled' : ''} onclick="MG.boardTool('arm-ban',${i})">حرمان</button>
    </div>` : ''}
  </div>`).join('')}</div>`;
  return html;
}
function boardQuestionHtml(b) {
  const o = b.open;
  let html = `<div class="card">
    <div class="row" style="justify-content:space-between">
      <span class="chip">${o.catEmoji} ${esc(o.catTitle)}</span>
      ${(() => { const t = Math.floor((o.row || 0) / 2); const d = [['سهل','diff-easy'],['متوسط','diff-med'],['تحدي','diff-hard']][t] || ['سهل','diff-easy'];
        return `<span class="badge diff-badge ${d[1]}"><span class="num">${o.value}</span> نقطة · ${d[0]}</span>`; })()}
      <span class="chip">دور ${b.teams[b.turn].emoji} ${esc(b.teams[b.turn].name)}${b.teams[b.turn].bot ? ' 🤖' : ''}</span>
    </div>
    ${timerHtml(o.endsAt, o.dur, o.paused, o.remain)}
    ${o.timeUp ? '<p class="center" style="color:var(--red);font-weight:800">⏰ انتهى الوقت!</p>' : ''}
    <div class="prompt">${esc(o.q)}</div>`;
  if (o.img) html += `<img class="qimg" id="qimg" src="${esc(o.img)}" alt="" decoding="async" onerror="this.onerror=null;this.src='${CAT_FALLBACK}'">
    ${isSpectator() ? '' : '<div class="center" style="margin:8px 0"><button class="tool-btn" onclick="MG.zoomImg(this)">🔍 تكبير</button></div>'}`;
  if (!o.revealed) {
    html += `<p class="muted center">إجابات سرية وصلت: <span class="num" data-secret-count>${b.secretCount}</span> 🔒 (لا تظهر حتى كشف الجواب)</p>`;
    if (!ui.tv) html += AnswerInputBar({ id: 'board-ans', placeholder: 'اكتب إجابتك سرًا من جوالك', label: 'إرسال 🔒' });
    if (isHost) html += `<div class="row" style="margin-top:14px;justify-content:center">
      <button class="btn ghost" onclick="MG.boardAct('toggle-timer')">${o.paused ? '▶️ استئناف المؤقت' : '⏸️ إيقاف المؤقت'}</button>
      <button class="btn amber" onclick="MG.boardAct('reveal-answer')">👁️ إظهار الإجابة</button></div>`;
  } else {
    html += `<div class="secret" style="padding:16px"><span class="muted">الإجابة:</span>
      <b style="font-size:1.5rem">${esc(o.answer)}</b></div>`;
    if (o.secretList && o.secretList.length) html += `<div class="card" style="margin:12px 0"><h3>إجابات الجوالات</h3>
      ${o.secretList.map(s => `<div>${esc(s.name)}: <b>${esc(s.text)}</b></div>`).join('')}</div>`;
    if (isHost) html += `<h3>إسناد النقاط</h3><div class="vote-grid">
      ${b.teams.map((t, i) => `<button class="vote-btn" onclick="MG.award(${i})">
        <span class="em">${t.emoji}</span>${i === b.turn ? 'صاحب الدور: ' : 'سرقة: '}${esc(t.name)}</button>`).join('')}
      <button class="vote-btn" onclick="MG.award(-1)"><span class="em">🚫</span>لا أحد</button></div>`;
    else html += '<p class="muted center">المضيف يسند النقاط...</p>';
  }
  return html + '</div>';
}
let qrLibPromise = null;
function ensureQrLib() {
  if (window.QRCode) return Promise.resolve(true);
  if (!qrLibPromise) qrLibPromise = new Promise(resolve => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js';
    sc.onload = () => resolve(true); sc.onerror = () => { qrLibPromise = null; resolve(false); };
    document.head.appendChild(sc);
  });
  return qrLibPromise;
}
function afterRender() {
  const qrEl = document.getElementById('qr');
  if (qrEl) {
    const sz = isSpectator() ? 340 : ui.tv ? 300 : 176;
    const key = inviteLink() + '|' + sz;
    if (qrEl.dataset.qrKey !== key) { // مكتبة QR تُحمّل كسولًا عند اللوبي فقط، لا مع بدء التطبيق
      ensureQrLib().then(ok => {
        const el = document.getElementById('qr');
        if (!el || el.dataset.qrKey === key) return;
        if (!ok) { el.innerHTML = '<div class="muted small center">تعذر تحميل رمز الدعوة — انسخ الرابط بدلًا منه</div>'; return; }
        el.innerHTML = ''; new QRCode(el, { text: inviteLink(), width: sz, height: sz });
        el.dataset.qrKey = key;
      });
    }
  }
  initDrawCanvas();
  paintDrawView();
  paintGalleryCanvases();
  fitDrawCanvas();
  const chatScroll = document.querySelector('[data-draw-chat-scroll]');
  if (chatScroll) chatScroll.scrollTop = chatScroll.scrollHeight;
  lettersAfterRender();
}
let lettersSpinTimer = null;
function lettersAfterRender() {
  syncLettersHelpDom();
  const spin = document.getElementById('letter-spin');
  if (spin && !spin.dataset.spinning) {
    spin.dataset.spinning = '1';
    clearInterval(lettersSpinTimer);
    lettersSpinTimer = setInterval(() => {
      const el = document.getElementById('letter-spin');
      if (!el) { clearInterval(lettersSpinTimer); lettersSpinTimer = null; return; }
      el.textContent = LETTER_POOL[Math.floor(Math.random() * LETTER_POOL.length)];
    }, 90);
  }
  // جمع الإجابات عند ستوب/انتهاء الوقت: قفل وblur وflush لما كُتب، مرة واحدة لكل جولة
  const g = S && S.game;
  if (!g || g.mech !== 'letters' || g.sub !== 'collect') return;
  if (g.stopRound) applyLettersStop(g.stopRound);
  else {
    const ae = document.activeElement;
    if (ae && ae.classList && ae.classList.contains('letters-input') && ae.blur) ae.blur();
    flushLettersSubmit();
  }
}
function queueDrawFlush(force) {
  const cur = drawState.cur; if (!cur) return;
  const flush = () => {
    drawState.flushTimer = null;
    const c = drawState.cur; if (!c) return;
    const from = c.sent || 0;
    if (from >= c.pts.length && !force) return;
    const pts = c.pts.slice(from);
    c.sent = c.pts.length;
    sendAct('draw-batch', { key: drawState.key, strokeId: c.id, batch: ++drawState.batchSeq,
      color: c.color, size: c.size, off: from, pts: flatPts(pts), done: !!force });
  };
  if (force) { clearTimeout(drawState.flushTimer); flush(); return; }
  if (!drawState.flushTimer) drawState.flushTimer = setTimeout(flush, 60); // تجميع 60ms
}
function initDrawCanvas() {
  const cv = document.getElementById('draw-canvas');
  if (!cv) { drawCtx = null; return; }
  const g = currentDrawGame();
  if (g && g.drawKey && drawState.key !== g.drawKey) resetDrawLocal(g.drawKey); // جولة جديدة: لا رسمة سابقة
  drawCtx = cv.getContext('2d');
  if (cv._mgInit) {
    // نفس العقدة المحفوظة: إعادة رسم من مخزن الضربات فقط عند تراجع/مسح/استعادة
    if (cv._mgVersion !== drawState.version) {
      paintStrokes(drawCtx, drawState.strokes, cv.width, cv.height);
      cv._mgVersion = drawState.version;
    }
    return;
  }
  cv._mgInit = true; cv._mgVersion = drawState.version;
  paintStrokes(drawCtx, drawState.strokes, cv.width, cv.height);
  const pos = e => { const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * cv.width, y: (e.clientY - r.top) / r.height * cv.height }; };
  cv.onpointerdown = e => {
    if (drawState.drawing || !myWordReady(currentDrawGame())) return; // لا رسم قبل وصول الكلمة
    e.preventDefault();
    drawState.pointerId = e.pointerId;
    try { cv.setPointerCapture(e.pointerId); } catch (err) {}
    drawState.cur = { id: uid() + '-' + (drawState.nextStroke++), color: drawState.color, size: drawState.size, pts: [pos(e)], sent: 0 };
    drawState.drawing = true;
    drawStroke(drawCtx, drawState.cur); // نقطة البداية تظهر فورًا حتى بلا حركة
    queueDrawFlush();
  };
  cv.onpointermove = e => { const cur = drawState.cur; if (!cur || e.pointerId !== drawState.pointerId) return;
    e.preventDefault();
    const evs = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
    evs.forEach(ev => {
      const last = cur.pts[cur.pts.length - 1]; const p = pos(ev);
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 2) return;
      cur.pts.push(p); drawStroke(drawCtx, cur, true);
    });
    queueDrawFlush(); };
  const endStroke = e => { if (e && drawState.pointerId != null && e.pointerId !== drawState.pointerId) return; const cur = drawState.cur; if (!cur) return; drawState.pointerId = null;
    queueDrawFlush(true);
    drawState.strokes.push(cur); drawState.cur = null; drawState.drawing = false;
    sendDrawImg(cv); }; // لقطة صورة احتياطية عند نهاية الضربة (مخنوقة)
  cv.onpointerup = endStroke;
  cv.onpointercancel = endStroke;
}
function drawStroke(ctx, st, onlyLast) {
  ctx.strokeStyle = st.color; ctx.lineWidth = st.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  const pts = st.pts;
  const solid = pts.filter(Boolean);
  if (!solid.length) return;
  if (onlyLast && pts.length > 1 && pts[pts.length - 1] && pts[pts.length - 2]) { ctx.moveTo(pts[pts.length - 2].x, pts[pts.length - 2].y); ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y); }
  else { let pen = false; pts.forEach(pt => { if (!pt) { pen = false; return; } if (pen) ctx.lineTo(pt.x, pt.y); else { ctx.moveTo(pt.x, pt.y); pen = true; } });
    if (solid.length === 1) ctx.lineTo(solid[0].x + .1, solid[0].y); }
  ctx.stroke();
}
function sendDrawImg(cv, force) {
  const now = Date.now();
  if (!force && now - drawState.lastSent < 4000) return; // احتياطي فقط، الضربات هي الأساس
  drawState.lastSent = now;
  const small = document.createElement('canvas'); small.width = 320; small.height = 240;
  small.getContext('2d').drawImage(cv, 0, 0, 320, 240);
  sendAct('draw-img', { key: drawState.key, img: small.toDataURL('image/jpeg', .55) });
}

// ---------- أفعال الواجهة ----------
function removePlayerData(pid) {
  S.players = S.players.filter(p => p.id !== pid);
  ensureExtras(); delete S.teams.assign[pid];
  if (S.bestDraw && S.bestDraw.votes) delete S.bestDraw.votes[pid];
  if (H) { delete (H.answers||{})[pid]; delete (H.votes||{})[pid];
    if (H.secret && H.secret.priv) delete H.secret.priv[pid];
  }
  if (S.game) { S.game.submitted = (S.game.submitted||[]).filter(id => id !== pid);
    if (S.game.participants) S.game.participants = S.game.participants.filter(id => id !== pid); }
  if (H && H.secret) {
    if (H.secret.spotEntries) delete H.secret.spotEntries[pid];
    if (H.secret.spotDrafts) delete H.secret.spotDrafts[pid];
  }
  if (isHost && S.game && S.game.mech === 'spotlie' && S.game.spot) {
    const g = S.game;
    g.spot.queue = (g.spot.queue || []).filter(id => id !== pid);
    if (g.spot.ownerId === pid && ['vote','turn-reveal'].includes(g.sub)) {
      if (!g.spot.skipped.includes(pid)) g.spot.skipped.push(pid);
      g.spot.ownerId = null; g.spot.options = null; g.spot.turnReveal = null; g.spot.turnId = '';
      startNextSpotTurn();
    }
  }
  // نقاط المزال تخرج من السجلين فلا ترجع له إن عاد بنفس الجهاز بعد تنظيف/طرد
  Object.values(ensureGameLedgers()).forEach(gl => (gl.entries || []).forEach(e => { if (e.delta) delete e.delta[pid]; })); syncFlatScoreLedger();
  if (S.tournament) { delete S.tournament.scores[pid]; delete S.tournament.cards[pid];
    if (Array.isArray(S.tournament.ledger)) S.tournament.ledger.forEach(e => { if (e.delta) delete e.delta[pid]; }); }
}
// ---------- v63: لعب فردي ضد الكمبيوتر ----------
// لاعبو الكمبيوتر لاعبون عاديون في S.players بشارة bot، وأفعالهم يحسمها
// المضيف الأساسي وحده عبر نفس معالجات الأفعال البشرية، فالنقاط والأسرار
// واكتمال الجولة كلها بنفس المنطق. مفاتيح الإنجاز في H.bot تُزامن للمساعدين،
// فبعد الترقية لا يتكرر فعل ولا نقطة.
const BOT_NAMES = ['روبو', 'فهيم', 'لمّاح', 'حكيم', 'سريع', 'نبيه', 'عبقري'];
const BOT_AVATARS = ['robot', 'owl', 'fox', 'panda', 'dino', 'cat', 'octopus'];
const BOT_MAX = 7;
function addBotPlayer() {
  if (!S || botPlayers().length >= BOT_MAX) return null;
  const used = new Set(S.players.map(p => p.name));
  const i = BOT_NAMES.findIndex(n => !used.has(n));
  const idx = i >= 0 ? i : botPlayers().length;
  const bot = { id: 'bot-' + uid(), name: BOT_NAMES[idx % BOT_NAMES.length],
    emoji: '🤖', avatar: BOT_AVATARS[idx % BOT_AVATARS.length],
    score: 0, online: true, bot: true };
  S.players.push(bot);
  ensureExtras();
  if (S.teams.enabled) S.teams.assign[bot.id] = teamMembers(0).length <= teamMembers(1).length ? 0 : 1;
  return bot;
}
function removeBotPlayer(pid) {
  const p = playerById(pid);
  if (!p || !p.bot) return false;
  const g = S.game;
  if (g && S.phase === 'game') {
    if (g.mech === 'hotpotato' && g.hot) {
      const wasCurrent = g.hot.currentId === pid;
      g.hot.alive = (g.hot.alive || []).filter(id => id !== pid);
      g.hot.order = (g.hot.order || []).filter(id => id !== pid);
      removePlayerData(pid);
      if (wasCurrent && g.sub === 'play') {
        const next = hotInsideAlive(g)[0];
        if (next) hotStartTurn(g, next); else return finishHotRound('one-inside'), true;
      }
      if (!maybeCompleteRound()) pushState();
      scheduleHostSync(true); return true;
    }
    const critical = (g.actorId === pid && g.sub === 'play') ||
      (g.mech === 'out' && H.secret && H.secret.outId === pid && ['secret', 'vote'].includes(g.sub));
    removePlayerData(pid);
    if (critical) { revealRound(); scheduleHostSync(true); return true; } // صاحب الدور/البرا انسحب: تُقفل الجولة دون تعليق
  } else removePlayerData(pid);
  if (S.board && !botPlayers().length) S.board.teams.forEach(t => { t.bot = false; });
  if (!maybeCompleteRound()) pushState();
  scheduleHostSync(true);
  return true;
}
function botCfg() {
  const lv = (S && S.botLevel) || 'medium';
  // سهل: أبطأ بوضوح وأخطاء أكثر — صعب: أسرع وأدق، دون إجابة فورية بأي مستوى
  if (lv === 'easy') return { lv, acc: 0.35, min: 5200, max: 11500,
    draw: { waitMs: 12000, strokes: 3, path: 950, area: 0.12, hit: [0.18, 0.35, 0.55], pace: 2600, clues: 3 } };
  if (lv === 'hard') return { lv, acc: 0.9, min: 1300, max: 3600,
    draw: { waitMs: 5000, strokes: 2, path: 450, area: 0.06, hit: [0.7, 0.85, 0.93], pace: 950, clues: 1 } };
  return { lv: 'medium', acc: 0.68, min: 2800, max: 6800,
    draw: { waitMs: 8000, strokes: 2, path: 650, area: 0.08, hit: [0.45, 0.65, 0.8], pace: 1400, clues: 2 } };
}
// مقاييس رسمة مرئية فعلًا عند المضيف: عدد الضربات وطول الخط ومساحة انتشارها،
// لا عدد النقاط وحده (خط واحد طويل مليء بالنقاط ولا يوضح شيئًا)
function botDrawMetrics(g) {
  const strokes = ((H.drawSync && H.drawSync.key === g.drawKey ? H.drawSync.strokes : []) || [])
    .filter(st => st && Array.isArray(st.p) && st.p.length >= 4);
  let pts = 0, path = 0, minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  strokes.forEach(st => {
    let px = null, py = null;
    for (let i = 0; i + 1 < st.p.length; i += 2) {
      const x = st.p[i], y = st.p[i + 1];
      if (x < 0 || y < 0) { px = py = null; continue; }
      pts++; minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      if (px != null) path += Math.hypot(x - px, y - py);
      px = x; py = y;
    }
  });
  const area = pts ? Math.max(0, maxX - minX) * Math.max(0, maxY - minY) / (DRAW_W * DRAW_H) : 0;
  const startedAt = g.endsAt && g.dur ? g.endsAt - g.dur * 1000 : null;
  return { strokes: strokes.length, pts, path: Math.round(path), area,
    elapsedMs: startedAt ? Math.max(0, Date.now() - startedAt) : 0 };
}
function botState() {
  H.bot = H.bot || { done: {}, plan: {} };
  H.bot.done = H.bot.done || {}; H.bot.plan = H.bot.plan || {};
  return H.bot;
}
// جدولة فعل كمبيوتر مرة واحدة: أول مشاهدة تحدد موعدًا بشريًا متغيرًا،
// والإنجاز يُقفل بالمفتاح قبل التنفيذ فلا يتكرر عند الترقية/إعادة الاتصال.
function botDue(key, delayMs) {
  const b = botState();
  if (b.done[key]) return false;
  if (!b.plan[key]) { b.plan[key] = Date.now() + delayMs; scheduleHostSync(); return false; }
  if (Date.now() < b.plan[key]) return false;
  b.done[key] = Date.now(); delete b.plan[key];
  return true;
}
function botDelay(scale) {
  const c = botCfg();
  return Math.round((c.min + Math.random() * (c.max - c.min)) * (scale || 1));
}
function botRoll(p) { return Math.random() < p; }
function botPick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function botHash(str) { let h = 0; for (const ch of String(str || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0; return h; }
function botAct(bot, type, data) {
  hostAction({ type, from: bot.id, role: 'player', isSpectator: false,
    data: { ...(data || {}), _inst: S.game ? S.game.instanceId : undefined } });
}
// بنوك إجابات عربية بحسب كلمات السؤال (أشهر إجابة أولًا)
const BOT_COMMON = [
  [/فطور/, ['فول', 'بيض', 'جبن', 'شاي']], [/كهرباء|انقطعت/, ['شمعة', 'جوال', 'كشاف', 'نوم']],
  [/أكلة سعودية|اكلة سعودية/, ['كبسة', 'مندي', 'جريش', 'مطازيز']], [/تمر/, ['قهوة', 'لبن', 'ماء']],
  [/سفر/, ['شاحن', 'جواز', 'شنطة', 'عطر']], [/طلعة|طلعه/, ['المغرب', 'العصر', 'بعد العشاء']],
  [/أطفال|اطفال/, ['غميضة', 'كورة', 'مطاردة']], [/تطبيق/, ['واتساب', 'سناب', 'يوتيوب']],
  [/حلى/, ['كنافة', 'لقيمات', 'بسبوسة', 'تمر']], [/مدينة سعودية|مدينه/, ['أبها', 'جدة', 'الرياض', 'الطائف']],
  [/رياضة|رياضه/, ['كرة قدم', 'سباحة', 'مشي']], [/يضيع/, ['مفاتيح', 'ريموت', 'شاحن']],
  [/هدية|هديه/, ['عطر', 'فلوس', 'ورد']], [/صوت/, ['منبه', 'جوال', 'باب']],
  [/قبل النوم/, ['جوال', 'شاي', 'تلفزيون']], [/فاكهة|فاكهه/, ['بطيخ', 'مانجو', 'عنب', 'برتقال']],
  [/حيوان أليف|حيوان اليف/, ['قطة', 'كلب', 'عصفور']], [/بقالة|بقاله/, ['حليب', 'خبز', 'بيض']],
  [/لون سيارة|لون سياره/, ['أبيض', 'أسود', 'فضي']], [/يضحك/, ['مقاطع', 'نكت', 'أصدقاء']],
  [/عزايم|عزيمة/, ['كبسة', 'مندي', 'ذبيحة']], [/ضيف/, ['قهوة', 'تمر', 'شاي']],
  [/سهر/, ['قهوة', 'شاي', 'جوال']], [/بلوت|لعبة ورق/, ['بلوت', 'هاند']], [/شاي/, ['بعد العشاء', 'العصر', 'المغرب']],
  [/رائحة|رائحه/, ['بخور', 'قهوة', 'مطر']], [/قهوة|قهوه/, ['البيت', 'المجلس', 'الكافيه']],
  [/مجلس/, ['قهوة', 'تمر', 'بخور']], [/هدف|لاعب|نادي|دوري|مباراة/, ['الهلال', 'النصر', 'الاتحاد', 'الأهلي']],
  [/أكلة|اكلة|طبق|أكل/, ['كبسة', 'برجر', 'مندي', 'بيتزا']], [/مشروب/, ['قهوة', 'شاي', 'عصير']],
];
function botCommonAnswer(prompt) {
  const hit = BOT_COMMON.find(([re]) => re.test(prompt || ''));
  const opts = hit ? hit[1] : ['قهوة', 'كبسة', 'جوال', 'شاي'];
  const c = botCfg();
  // الأشهر باحتمال الصعوبة، وإلا بديل — فيحدث تطابق غالبًا لا دائمًا
  return botRoll(c.acc) ? opts[0] : botPick(opts.slice(1).length ? opts.slice(1) : opts);
}
const BOT_FIVE = [
  [/أكلات شعبية|اكلات/, ['كبسة', 'مندي', 'جريش', 'مطازيز', 'قرصان', 'مرقوق']],
  [/مدن سعودية|مدن/, ['الرياض', 'جدة', 'أبها', 'الدمام', 'الطائف', 'تبوك']],
  [/حيوانات/, ['أسد', 'جمل', 'حصان', 'قطة', 'ذئب', 'غزال']],
  [/ألوان|الوان/, ['أحمر', 'أزرق', 'أخضر', 'أصفر', 'أبيض', 'أسود']],
  [/فواكه/, ['تفاح', 'موز', 'عنب', 'بطيخ', 'مانجو', 'برتقال']],
  [/أندية|اندية/, ['الهلال', 'النصر', 'الاتحاد', 'الأهلي', 'الشباب', 'الاتفاق']],
  [/مطبخ/, ['قدر', 'ملعقة', 'سكين', 'صحن', 'فرن', 'ثلاجة']],
  [/مهن/, ['طبيب', 'معلم', 'مهندس', 'نجار', 'خباز', 'سائق']],
  [/دول عربية|دول/, ['السعودية', 'مصر', 'الأردن', 'الكويت', 'المغرب', 'عمان']],
  [/سفر/, ['جواز', 'شنطة', 'شاحن', 'تذكرة', 'فندق', 'كاميرا']],
  [/مشروبات/, ['قهوة', 'شاي', 'عصير', 'لبن', 'ماء', 'ليموناضة']],
  [/طيور/, ['صقر', 'حمامة', 'بطة', 'نسر', 'عصفور', 'بومة']],
  [/أجهزة|اجهزة/, ['جوال', 'تلفزيون', 'ثلاجة', 'غسالة', 'مكيف', 'لابتوب']],
  [/ألعاب أطفال|العاب/, ['غميضة', 'كورة', 'مطاردة', 'بلوت', 'شطرنج', 'نط حبل']],
  [/أخضر|اخضر/, ['شجرة', 'خيار', 'نعناع', 'ليمون', 'عشب', 'ضفدع']],
  [/خبز|معجنات/, ['تميس', 'صامولي', 'كرواسون', 'فطيرة', 'مناقيش', 'بريوش']],
  [/بحار|أنهار|انهار/, ['البحر الأحمر', 'النيل', 'الفرات', 'دجلة', 'الخليج', 'المتوسط']],
  [/سيارة|سياره/, ['كفر', 'مقود', 'مراية', 'باب', 'محرك', 'فرامل']],
  [/حلويات/, ['كنافة', 'بسبوسة', 'لقيمات', 'بقلاوة', 'مهلبية', 'كيك']],
  [/رياضات/, ['كرة قدم', 'سباحة', 'تنس', 'ملاكمة', 'جري', 'سلة']],
  [/مجلس/, ['قهوة', 'تمر', 'بخور', 'دلة', 'فنجان', 'مسند']],
  [/بحر/, ['جدة', 'الدمام', 'ينبع', 'الجبيل', 'الخبر', 'جازان']],
  [/صفراء|أصفر/, ['موز', 'ليمون', 'شمس', 'ذرة', 'أناناس', 'جبن']],
  [/تمر/, ['سكري', 'خلاص', 'عجوة', 'صفري', 'عنبرة', 'شيشي']],
  [/شنطة|حقيبة/, ['محفظة', 'مفاتيح', 'جوال', 'عطر', 'مناديل', 'قلم']],
];
function botListItems(prompt, n) {
  const bankItems = catBankItems(prompt);
  const hit = BOT_FIVE.find(([re]) => re.test(prompt || ''));
  const pool = bankItems && bankItems.length ? [...bankItems] : hit ? [...hit[1]] : ['قهوة', 'كبسة', 'جمل', 'باب', 'شمس', 'كتاب'];
  const out = [];
  while (out.length < Math.min(n, pool.length))
    out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out;
}
const BOT_SPOT = {
  self: [['أحب القهوة العربية كثيرًا', 'أمشي كل يوم نصف ساعة', 'أعرف أطبخ الكبسة بنفسي'],
    ['سافرت مرة بالقطار', 'أحب الشاي بالنعناع', 'أجيد لعب البلوت']],
  football: [['أتابع الدوري السعودي كل أسبوع', 'أحب مباريات الديربي', 'ألعب كورة مع أصحابي'],
    ['أعرف أسماء لاعبين كثيرين', 'أشجع فريقي من زمان', 'أحب ضربات الجزاء']],
  movies: [['أحب الأفلام الكوميدية', 'أشاهد فيلمًا كل جمعة', 'أحب فشار السينما'],
    ['أعيد مشاهدة فيلمي المفضل', 'أحب أفلام المغامرات', 'أعرف ممثلين مشهورين']],
  misc: [['أحب المطر والجو البارد', 'أقرأ قبل النوم أحيانًا', 'أجيد ترتيب المجلس'],
    ['أحب رائحة البخور', 'أستيقظ بدري غالبًا', 'أحب رحلات البر']],
};
const BOT_OUT_CLUES = {
  'أكلات': ['تنحط على السفرة وتجمع الناس', 'ريحتها تفتح النفس', 'تنوكل وهي حارة غالبًا'],
  'أماكن': ['نروح له ونقضي فيه وقت', 'له باب وندخله', 'ناس كثير تعرفه'],
  'أدوات': ['نستعملها بيدنا كل يوم تقريبًا', 'تنحط في البيت غالبًا', 'تفيدنا في شغل معين'],
  'حيوانات': ['يتحرك وله صوت معروف', 'نشوفه في الطبيعة أو عند الناس', 'له أكل خاص فيه'],
  'مهن': ['شغلته تفيد الناس', 'يلبس لبس يناسب شغله', 'نحتاجه في مواقف معينة'],
  'رياضة': ['فيها حركة ومنافسة', 'الناس تتابعها وتتحمس', 'تحتاج لياقة وتركيز'],
};
const BOT_OUT_BLUFF = ['أنا أشوفها شيء نتعامل معه كثير', 'معروفة عند الكل تقريبًا',
  'تفيدنا في وقتها وما نستغني عنها', 'أظن الكل جرّبها مرة على الأقل'];
const BOT_FORBIDDEN_CLUES = {
  'قهوة': ['مشروب المجلس الأول مع التمر', 'تُصب من الدلة في فنجان صغير'],
  'جمل': ['سفينة الصحراء ويتحمل العطش', 'حيوان له سنام ويمشي في البر'],
  'مطر': ['ينزل من الغيم ويفرح الناس', 'بعده تطلع ريحة الأرض الحلوة'],
  'بحر': ['ماء واسع فيه سفن وسمك', 'نروح له في جدة ونسبح'],
  'مدرسة': ['مكان الطلاب والمعلمين والحصص', 'ندخلها الصباح ونتعلم فيها'],
  'طائرة': ['تطير بنا بين المدن والدول', 'لها جناحان وتقلع من المطار'],
  'كبسة': ['أشهر أكلة عندنا مع الدجاج', 'رز متبل ينحط في صحن كبير'],
  'نخلة': ['شجرة طويلة تعطينا التمر', 'رمز في علمنا وتتحمل الحر'],
  'سوق': ['مكان البيع والشراء والمحلات', 'نروح له نشتري أغراضنا'],
  'هاتف': ['جهاز في جيبك تكلم به وتتصفح', 'يرن ويوصلك برسائل كثيرة'],
  'سيارة': ['تمشي بنا في الشوارع بأربع عجلات', 'نعبيها بنزين ونقودها'],
  'قمر': ['يضوي في السماء بالليل', 'نشوفه هلال ثم يكتمل'],
  'كتاب': ['صفحات نقرأها ونتعلم منها', 'ينحط في المكتبة وله غلاف'],
  'باب': ['نفتحه وندخل منه للغرفة', 'له مقبض ومفتاح يقفله'],
  'شمس': ['تطلع الصباح وتنور الدنيا', 'حرارتها قوية في الصيف'],
  'مفتاح': ['صغير ويفتح القفل', 'ينحط في الجيب مع السلسلة'],
  'ثلاجة': ['تحفظ الأكل باردًا في المطبخ', 'نفتحها نلقى الحليب والعصير'],
  'ساعة': ['تقول لنا الوقت بالعقارب', 'تلبس في اليد أو تعلق بالجدار'],
  'خيمة': ['نسكنها في البر والكشتات', 'تنصب بالأوتاد والحبال'],
  'صقر': ['طائر جارح سريع وعينه حادة', 'يستخدم في المقناص والصيد'],
};
function botPhotoImage(prompt, bot) {
  const icons = [[/قهوة|دلة|فنجان/, '☕'], [/أحمر|احمر/, '🔴'], [/أزرق|ازرق/, '🔵'],
    [/أخضر|اخضر|نبات|شجرة/, '🌳'], [/كتاب/, '📚'], [/باب/, '🚪'], [/سيارة/, '🚗'],
    [/حيوان|قط|كلب/, '🐱'], [/أكل|طبق|كبسة/, '🍽️'], [/سماء|غيم/, '☁️'], [/ظل/, '🌑'],
    [/دائري|دائرة/, '⭕'], [/حذاء/, '👟'], [/ماء|كوب/, '💧'], [/نور|مصباح/, '💡']];
  const hit = icons.find(([re]) => re.test(prompt || ''));
  const icon = hit ? hit[1] : '📸';
  const hues = [['#123a6d', '#f6c453'], ['#0d5c46', '#ffd166'], ['#5b2a86', '#ffb703'], ['#7f1d3a', '#ffe08a']];
  const [bg, fg] = hues[botHash(bot.id) % hues.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">` +
    `<rect width="640" height="480" fill="${bg}"/>` +
    `<circle cx="320" cy="205" r="130" fill="${fg}"/>` +
    `<text x="320" y="255" font-size="150" text-anchor="middle">${icon}</text>` +
    `<text x="320" y="405" font-size="44" font-family="sans-serif" font-weight="bold" fill="#ffffff" text-anchor="middle">رسمة الكمبيوتر 🤖</text></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
}
// رسم الكمبيوتر: خطوط بسيطة مفهومة تظهر تدريجيًا على نفس لوحة الرسمة
function botStroke(pts, color, width) {
  return { color: color || '#1f2937', width: width || 7, pts };
}
function botLine(x1, y1, x2, y2, color) { return botStroke([[x1, y1], [x2, y2]], color); }
function botCircle(cx, cy, r, color) {
  const pts = [];
  for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2; pts.push([Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))]); }
  return botStroke(pts, color);
}
function botRect(x, y, w, h, color) {
  return botStroke([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], color);
}
function botDrawStrokes(word) {
  const ink = '#1f2937', sun = () => [botCircle(560, 70, 34, '#f59e0b'),
    botLine(560, 15, 560, 28, '#f59e0b'), botLine(505, 70, 518, 70, '#f59e0b'), botLine(602, 70, 615, 70, '#f59e0b')];
  const ground = () => [botLine(40, 430, 600, 430, '#16a34a')];
  const shapes = {
    'بيت': [botRect(220, 230, 200, 180, ink), botStroke([[200, 230], [320, 130], [440, 230]], '#dc2626'),
      botRect(295, 320, 55, 90, '#92400e'), botRect(245, 265, 45, 45, '#38bdf8')],
    'شجرة': [botRect(300, 300, 42, 130, '#92400e'), botCircle(320, 215, 95, '#16a34a'),
      botCircle(255, 260, 55, '#16a34a'), botCircle(390, 260, 55, '#16a34a')],
    'سيارة': [botRect(150, 280, 340, 85, '#2563eb'), botStroke([[215, 280], [270, 205], [390, 205], [445, 280]], '#2563eb'),
      botCircle(225, 375, 42, ink), botCircle(425, 375, 42, ink)],
    'سمكة': [botStroke([[140, 240], [260, 150], [430, 150], [520, 240], [430, 330], [260, 330], [140, 240]], '#0284c7'),
      botStroke([[140, 240], [80, 170], [80, 310], [140, 240]], '#0284c7'), botCircle(450, 220, 12, ink)],
    'قمر': [botStroke(Array.from({ length: 25 }, (_, i) => { const a = -1.2 + i / 24 * 2.4;
      return [Math.round(330 + 130 * Math.cos(a)), Math.round(240 + 150 * Math.sin(a))]; }), '#f59e0b'),
      botStroke(Array.from({ length: 25 }, (_, i) => { const a = 1.2 - i / 24 * 2.4;
      return [Math.round(395 + 105 * Math.cos(a)), Math.round(240 + 150 * Math.sin(a))]; }), '#f59e0b')],
    'تفاحة': [botCircle(320, 275, 115, '#dc2626'), botLine(320, 165, 345, 105, '#92400e'),
      botStroke([[345, 115], [420, 80], [430, 145], [355, 150]], '#16a34a')],
    'سفينة': [botStroke([[140, 340], [500, 340], [450, 420], [200, 420], [140, 340]], '#92400e'),
      botLine(320, 340, 320, 130, ink), botStroke([[320, 140], [320, 300], [450, 300], [320, 140]], '#38bdf8')],
    'جبل': [botStroke([[90, 420], [320, 120], [550, 420]], '#64748b'),
      botStroke([[275, 185], [320, 120], [368, 185], [340, 165], [320, 190], [298, 165], [275, 185]], '#e2e8f0')],
    'وردة': [botLine(320, 430, 320, 250, '#16a34a'), botCircle(320, 175, 42, '#ec4899'),
      botCircle(255, 205, 38, '#ec4899'), botCircle(385, 205, 38, '#ec4899'), botCircle(320, 215, 30, '#f59e0b')],
    'نجمة': [botStroke([[320, 90], [365, 215], [500, 220], [395, 305], [430, 435], [320, 355],
      [210, 435], [245, 305], [140, 220], [275, 215], [320, 90]], '#f59e0b')],
    'باب': [botRect(235, 90, 175, 350, '#92400e'), botCircle(380, 270, 13, '#f59e0b'),
      botRect(265, 130, 115, 110, '#b45309')],
    'طائرة': [botStroke([[90, 270], [430, 270], [550, 215], [560, 270], [450, 320], [120, 320], [90, 270]], '#0284c7'),
      botStroke([[285, 270], [350, 150], [420, 150], [395, 270]], '#38bdf8'),
      botStroke([[120, 275], [70, 190], [125, 190], [165, 260]], '#dc2626')],
    'جمل': [botStroke([[150, 300], [210, 225], [285, 225], [330, 180], [395, 225], [470, 225], [505, 300]], '#b45309'),
      botLine(505, 300, 545, 205, '#b45309'), botLine(545, 205, 590, 215, '#b45309'),
      botLine(205, 300, 205, 425, '#b45309'), botLine(455, 300, 455, 425, '#b45309')],
    'سحابة': [botCircle(235, 245, 75, '#38bdf8'), botCircle(330, 205, 95, '#38bdf8'),
      botCircle(430, 250, 72, '#38bdf8'), botLine(180, 320, 490, 320, '#38bdf8')],
    'فراشة': [botCircle(225, 205, 80, '#a855f7'), botCircle(420, 205, 80, '#ec4899'),
      botCircle(240, 320, 62, '#ec4899'), botCircle(405, 320, 62, '#a855f7'),
      botLine(322, 150, 322, 390, ink)],
    'خيمة': [botStroke([[110, 425], [320, 140], [530, 425]], '#d97706'),
      botStroke([[265, 425], [320, 300], [380, 425]], '#92400e')],
    'مفتاح': [botCircle(210, 240, 85, '#f59e0b'), botLine(280, 240, 520, 240, '#f59e0b'),
      botLine(455, 240, 455, 320, '#f59e0b'), botLine(520, 240, 520, 300, '#f59e0b')],
    'كرسي': [botRect(235, 130, 30, 190, '#92400e'), botRect(235, 300, 190, 32, '#b45309'),
      botLine(255, 332, 255, 435, '#92400e'), botLine(405, 332, 405, 435, '#92400e')],
    'ساعة': [botCircle(320, 245, 140, ink), botLine(320, 245, 320, 150, ink), botLine(320, 245, 395, 285, '#dc2626')],
    'نظارة': [botCircle(225, 245, 78, ink), botCircle(420, 245, 78, ink), botLine(303, 235, 342, 235, ink)],
    'كتاب': [botRect(205, 105, 235, 320, '#2563eb'), botLine(240, 105, 240, 425, '#93c5fd'),
      botLine(275, 180, 400, 180, '#ffffff'), botLine(275, 235, 400, 235, '#ffffff')],
    'هاتف': [botRect(255, 80, 135, 330, ink), botLine(300, 370, 350, 370, '#38bdf8')],
    'ثلاجة': [botRect(235, 75, 175, 365, '#64748b'), botLine(235, 190, 410, 190, '#64748b'),
      botLine(385, 120, 385, 165, ink), botLine(385, 220, 385, 290, ink)],
    'برج': [botStroke([[275, 440], [305, 110], [340, 110], [370, 440]], '#64748b'),
      botLine(292, 250, 355, 250, '#38bdf8'), botLine(285, 350, 362, 350, '#38bdf8')],
    'قارب': [botStroke([[130, 340], [510, 340], [450, 425], [195, 425], [130, 340]], '#0284c7'),
      botLine(320, 340, 320, 150, ink), botStroke([[320, 160], [320, 320], [455, 320], [320, 160]], '#f59e0b')],
    'برتقالة': [botCircle(320, 275, 120, '#f97316'), botLine(320, 160, 350, 105, '#16a34a')],
    'مروحة': [botCircle(320, 215, 28, ink), botCircle(320, 110, 62, '#38bdf8'),
      botCircle(215, 280, 62, '#38bdf8'), botCircle(425, 280, 62, '#38bdf8'), botLine(320, 245, 320, 435, ink)],
    'مصباح': [botStroke([[255, 230], [320, 110], [390, 230]], '#f59e0b'), botLine(320, 230, 320, 400, ink),
      botLine(255, 425, 390, 425, ink), botCircle(320, 255, 26, '#fde68a')],
    'مظلة': [botStroke(Array.from({ length: 25 }, (_, i) => { const a = Math.PI + i / 24 * Math.PI;
      return [Math.round(320 + 190 * Math.cos(a)), Math.round(250 + 150 * Math.sin(a))]; }), '#dc2626'),
      botLine(320, 105, 320, 390, ink), botStroke([[320, 390], [320, 425], [365, 425]], ink)],
    'دراجة': [botCircle(190, 350, 72, ink), botCircle(455, 350, 72, ink),
      botStroke([[190, 350], [300, 235], [455, 350], [330, 350], [300, 235]], '#2563eb')],
    'مقص': [botCircle(215, 360, 48, ink), botCircle(215, 150, 48, ink),
      botLine(250, 330, 480, 130, '#64748b'), botLine(250, 180, 480, 380, '#64748b')],
    'شمعة': [botRect(275, 230, 95, 200, '#fde68a'),
      botStroke([[322, 110], [355, 175], [322, 215], [292, 175], [322, 110]], '#f97316')],
  };
  const main = shapes[word] || [botCircle(320, 240, 110, '#7c3aed'),
    botLine(320, 130, 320, 350, ink), botLine(210, 240, 430, 240, ink)];
  return [...sun(), ...main, ...ground()];
}
function botLettersAnswer(bot, g) {
  const letter = g.letter || '';
  const c = botCfg();
  const dict = (D.LETTER_DICT || {});
  const wordsOf = key => String(dict[key] || '').split(/\s+/).filter(w => w && lettersValid(w, letter));
  return (g.cats || []).map(cat => {
    const key = lettersCatId(cat);
    let pool = key ? wordsOf(key) : [];
    if (!pool.length) pool = LETTER_CAT_IDS_ALL.flatMap(wordsOf);
    if (!pool.length) return '';
    const roll = Math.random();
    if (roll < (c.lv === 'easy' ? 0.28 : c.lv === 'medium' ? 0.08 : 0.01)) return '';
    // إزاحة ثابتة لكل كمبيوتر تقلل التكرار، وسهل يكرر أحيانًا
    const off = c.lv === 'easy' && botRoll(0.3) ? 0 : botHash(bot.id + cat) % Math.min(pool.length, 9);
    let word = pool[(botHash(g.instanceId + cat) + off) % pool.length];
    if (roll > (c.lv === 'easy' ? 0.82 : 0.94) && c.lv !== 'hard' && key) { // خطأ مقصود أحيانًا: كلمة من فقرة ثانية
      const other = [...LETTER_CAT_IDS_ALL,'other']
        .filter(k => k !== key).flatMap(wordsOf);
      if (other.length) word = botPick(other);
    }
    return word;
  });
}
function botTrapSentence(banned) {
  const pool = ['أحب أجلس في المجلس مع الأهل ونشرب القهوة ونتكلم عن يومنا',
    'رحنا للبر يوم الجمعة وشوينا العشاء تحت النجوم والجو كان جميلًا',
    'أمشي في الحديقة كل صباح وأسمع صوت العصافير قبل دوامي',
    'طبخت أمي كبسة لذيذة وجمعتنا حول السفرة وقت الغداء',
    'سافرنا إلى أبها واستمتعنا بالجو البارد والمناظر الخضراء',
    'ألعب كورة مع أصحابي في الحارة بعد صلاة العصر دائمًا',
    'اشتريت هدية لأخي من السوق وفرح بها كثيرًا عند عودتي',
    'قرأت كتابًا مفيدًا عن تاريخ بلادنا قبل أن أنام البارحة'];
  const clean = pool.filter(s => trapJudgeText(s, banned).status === 'clean');
  if (clean.length) return botPick(clean);
  const vocab = ['مجلس', 'قهوة', 'أهل', 'بر', 'جو', 'جميل', 'كبسة', 'سفر', 'حديقة',
    'صباح', 'كتاب', 'سوق', 'هدية', 'لعبة', 'أصحاب', 'عشاء', 'نجوم', 'بحر', 'مدينة'];
  const words = vocab.filter(w => !trapNorm(w).includes(trapNorm(banned)));
  return words.slice(0, 7).join(' ') + ' عندنا';
}
function botBoardTick() {
  const b = S.board;
  if (!b || !b.teams.some(t => t.bot)) return;
  const keyBase = 'board:' + (b.id || '');
  if (!b.open) {
    const turn = b.teams[b.turn];
    if (!turn || !turn.bot) return;
    const free = b.cells.filter(c => !c.used);
    if (!free.length) return;
    if (!botDue(keyBase + ':pick:' + b.cells.filter(c => c.used).length + ':' + b.turn, botDelay(0.7))) return;
    const c = botCfg();
    const sorted = [...free].sort((x, y) => x.value - y.value);
    const cell = c.lv === 'easy' ? botPick(sorted.slice(0, Math.ceil(sorted.length / 2)))
      : c.lv === 'hard' ? botPick(sorted.slice(Math.floor(sorted.length / 2))) : botPick(sorted);
    if (c.lv === 'hard' && cell.value >= Math.max(...b.values) && !turn.doubleUsed && botRoll(0.5))
      boardAction('arm-double', S.hostId, { team: b.turn });
    boardAction('open-cell', S.hostId, { cat: cell.cat, row: cell.row });
    return;
  }
  const open = b.open;
  if (open.revealed) return;
  const openId = open.openId || (open.cat + ':' + open.row);
  const secret = (H.boardCells || {})[open.cat + ':' + open.row] || {};
  const turnBot = b.teams[b.turn] && b.teams[b.turn].bot;
  // كل كمبيوتر يكتب إجابته سرًا مثل البشر
  botPlayers().forEach((bot, bi) => {
    if (!botDue(keyBase + ':ans:' + openId + ':' + bot.id, botDelay(0.8))) return;
    const c = botCfg();
    const hardCell = open.value >= Math.max(...b.values);
    const p = Math.max(0.12, c.acc - (hardCell ? 0.18 : 0));
    const correct = botRoll(p);
    H.bot = botState();
    H.bot.boardRoll = H.bot.boardRoll || {};
    if (turnBot && bi === 0) H.bot.boardRoll[openId] = correct;
    boardAction('board-answer', bot.id, { text: correct ? (secret.a || 'إجابة صحيحة') : botPick(['ما أعرف', 'أظنها شيء ثاني', 'نسيتها']) });
  });
  if (!turnBot) return; // دور فريقك: أنت تكشف وتمنح
  if (!botDue(keyBase + ':reveal:' + openId, botDelay(1.5) + 2500)) return;
  const correct = !!(botState().boardRoll || {})[openId];
  boardAction('reveal-answer', S.hostId, {});
  // سرقة: إن أجاب الإنسان صح ولم يصب الكمبيوتر تذهب له النقاط
  let winner = correct ? b.turn : -1;
  if (!correct && H.boardOpen && secret.a) {
    const human = Object.entries(H.boardOpen.answers || {})
      .find(([pid, txt]) => !isBotId(pid) && norm(txt) === norm(secret.a));
    if (human) winner = b.teams.findIndex(t => !t.bot);
  }
  boardAction('award', S.hostId, { team: winner });
}
function botTick() {
  if (!isHost || !S || !H) return;
  const bots = botPlayers();
  if (!bots.length) return;
  if (S.phase === 'board') return botBoardTick();
  const g = S.game;
  if (S.phase !== 'game' || !g) return;
  const c = botCfg();
  const inst = g.instanceId || g.roundId || '';
  const participants = (g.participants || []).filter(id => isBotId(id));
  const myBots = bots.filter(b => participants.includes(b.id));
  const submitted = id => (g.submitted || []).includes(id);
  // الجرس: الكمبيوتر يضغط بعد تأخير بشري
  if (S.buzzer && S.buzzer.enabled && !S.buzzer.winnerId && g.sub === 'play') {
    const bot = myBots[0];
    if (bot && botDue(inst + ':buzz:' + bot.id, botDelay(0.6)))
      hostAction({ type: 'buzzer', from: bot.id, role: 'player', data: {} });
  }
  if (g.mech === 'spotlie') {
    if (g.sub === 'write') myBots.forEach(bot => {
      if (submitted(bot.id)) return;
      if (!botDue(inst + ':spot-write:' + bot.id, botDelay())) return;
      const domain = g.domain || (g.cfg && g.cfg.domain) || 'misc';
      const sets = BOT_SPOT[domain] || BOT_SPOT.misc;
      const sentences = [...sets[botHash(bot.id + inst) % sets.length]];
      botAct(bot, 'spot-submit', { sentences, lieIndex: Math.floor(Math.random() * 3),
        roundId: g.roundId || inst });
    });
    else if (g.sub === 'vote' && g.spot) myBots.forEach(bot => {
      if (bot.id === g.spot.ownerId || submitted(bot.id)) return;
      if (!botDue(inst + ':spot-vote:' + g.spot.turnId + ':' + bot.id, botDelay())) return;
      const entry = (H.secret && H.secret.spotEntries || {})[g.spot.ownerId];
      const lie = entry ? entry.lieIndex : 0;
      const value = botRoll(c.acc) ? lie : botPick([0, 1, 2].filter(i => i !== lie));
      botAct(bot, 'spot-vote', { value, turnId: g.spot.turnId });
    });
    else if (g.sub === 'turn-reveal' && botDue(inst + ':spot-next:' + (g.spot && g.spot.turnId), 2800)) {
      modAction(S.hostId, { action: 'spot-approve', actionId: 'bot-' + inst + (g.spot && g.spot.turnId),
        turnId: g.spot && g.spot.turnId });
      setTimeout(() => { if (isHost && S.game && S.game.mech === 'spotlie' && S.game.sub === 'turn-reveal')
        modAction(S.hostId, { action: 'spot-next', actionId: 'botn-' + inst + (g.spot && g.spot.turnId),
          turnId: g.spot && g.spot.turnId }); }, 500);
    }
    return;
  }
  if (g.mech === 'hotpotato') {
    if (g.sub !== 'play' || !g.hot) return;
    const bot = myBots.find(b => b.id === g.hot.currentId);
    if (!bot) return;
    const boomChance = c.lv === 'easy' ? 0.18 : c.lv === 'medium' ? 0.07 : 0.02;
    if (botRoll(boomChance) && !botState().done[inst + ':hot:' + g.hot.turnId]) {
      // يتباطأ أحيانًا حتى ينفجر العدّاد — يُقفل المفتاح فلا يجيب متأخرًا
      if (botDue(inst + ':hot:' + g.hot.turnId, 60 * 1000)) return;
      return;
    }
    if (!botDue(inst + ':hot:' + g.hot.turnId, botDelay(c.lv === 'easy' ? 0.75 : 0.45))) return;
    const used = new Set((g.hot.answers || []).map(a => a.key));
    const items = botListItems(g.prompt, 6).concat(botCommonAnswer(g.prompt));
    const answer = items.find(x => !used.has(hiveKey(x)) && catAnswerOk(g.prompt, x)) || (catBankItems(g.prompt) || items).find(x => !used.has(hiveKey(x))); if (!answer) return;
    botAct(bot, 'hot-answer', { text: answer, turnId: g.hot.turnId, roundId: g.roundId || inst });
    return;
  }
  if (g.mech === 'letters') {
    if (g.sub === 'reveal' && g.judge) {
      // الكمبيوتر يصوّت على المجهولة مثل اللاعبين (لا على إجابته)
      g.judge.entries.forEach((e, idx) => {
        if (!e.pending) return;
        myBots.forEach((bot, bi) => {
          if (bot.id === e.pid || (e.votes && bot.id in e.votes)) return;
          if (!botDue(inst + ':letters-vote:' + idx + ':' + bot.id, 900 + bi * 700 + idx * 350)) return;
          botAct(bot, 'letters-vote', { idx, accepted: botRoll(c.lv === 'easy' ? 0.55 : c.lv === 'hard' ? 0.4 : 0.48), roundId: g.roundId || inst });
        });
      });
      return;
    }
    if (g.sub !== 'play') return;
    myBots.forEach(bot => {
      if (submitted(bot.id)) return;
      if (!botDue(inst + ':letters:' + bot.id, botDelay(1.6))) return;
      botAct(bot, 'letters-submit', { answers: botLettersAnswer(bot, g), roundId: g.roundId || inst });
    });
    return;
  }
  if (g.mech === 'out') {
    const secret = H.secret || {};
    if (g.sub === 'secret') {
      myBots.forEach((bot, bi) => {
        if (!botDue(inst + ':out-chat:' + bot.id, botDelay(0.55) + bi * (c.lv === 'easy' ? 3800 : c.lv === 'hard' ? 1700 : 2600))) return;
        const isOut = secret.outId === bot.id;
        const clues = BOT_OUT_CLUES[g.category] || BOT_OUT_BLUFF;
        const text = isOut ? botPick(BOT_OUT_BLUFF) : clues[bi % clues.length];
        g.chat = [...(g.chat || []), { pid: bot.id, name: bot.name, emoji: '🤖', text }].slice(-12);
        pushState();
      });
    } else if (g.sub === 'vote') {
      myBots.forEach(bot => {
        if (submitted(bot.id)) return;
        if (!botDue(inst + ':out-vote:' + bot.id, botDelay())) return;
        const others = (g.participants || []).filter(id => id !== bot.id);
        let target;
        if (secret.outId === bot.id) target = botPick(others);
        else target = botRoll(c.acc) ? secret.outId : botPick(others.filter(id => id !== secret.outId).concat(secret.outId));
        botAct(bot, 'vote', { value: target });
      });
    } else if (g.sub === 'rescue') {
      const bot = myBots.find(b => b.id === secret.outId);
      if (bot && botDue(inst + ':out-rescue:' + bot.id, botDelay())) {
        const opts = ((secret.priv || {})[bot.id] || {}).rescue ? secret.priv[bot.id].rescue.options : [secret.word];
        const word = secret.word || '';
        const value = botRoll(c.acc * 0.8) ? word : botPick(opts.filter(o => o !== word).concat(word));
        botAct(bot, 'rescue', { value });
      }
    }
    return;
  }
  if (g.sub === 'vote' && g.mech === 'photo') {
    myBots.forEach(bot => {
      if (submitted(bot.id)) return;
      if (!botDue(inst + ':photo-vote:' + bot.id, botDelay(0.8))) return;
      const options = (g.photos || []).map(p => p.pid).filter(id => id !== bot.id);
      if (options.length) botAct(bot, 'vote', { value: botPick(options) });
    });
    return;
  }
  if (g.sub !== 'play') return;
  // صاحب الدور كمبيوتر: يرسم / يلمّح
  if ((g.mech === 'draw' || g.mech === 'forbidden') && isBotId(g.actorId)) {
    const bot = playerById(g.actorId);
    const word = (H.secret && H.secret.word) || '';
    if (g.mech === 'draw') {
      const strokes = botDrawStrokes(word);
      // ضربة ضربة بسرعة الصعوبة: سهل يرسم على مهله، وصعب أسرع — لا رسمة كاملة دفعة واحدة
      strokes.forEach((st, sIdx) => {
        if (!botDue(inst + ':draw:' + bot.id + ':' + sIdx,
          (c.lv === 'easy' ? 1800 : c.lv === 'hard' ? 700 : 1100) + sIdx * c.draw.pace)) return;
        hostApplyDrawBatch(bot.id, { key: g.drawKey, strokeId: 'bot-' + sIdx,
          batch: sIdx + 1, color: st.color, size: st.width, off: 0,
          pts: st.pts.flatMap(pt => [pt[0], pt[1]]) });
      });
    } else {
      const clues = BOT_FORBIDDEN_CLUES[word] ||
        ['شيء معروف نتعامل معه في يومنا', 'فكّر في مكانه واستعماله المعتاد'];
      clues.forEach((clue, i) => {
        if (botDue(inst + ':clue:' + bot.id + ':' + i, botDelay(0.5) + i * (c.lv === 'easy' ? 6500 : c.lv === 'hard' ? 3000 : 4500)))
          botAct(bot, 'clue', { text: clue });
      });
    }
  }
  myBots.forEach((bot, bi) => {
    if (bot.id === g.actorId) return;
    if (g.mech === 'photoguess') {
      // لا يخمّن قبل وضوح كافٍ: نسبة انقضاء الوقت بحسب الصعوبة،
      // ثم تخمينات متدرجة باحتمال إصابة يرتفع مع الوضوح
      const frac = g.dur ? 1 - Math.max(0, (g.endsAt - Date.now()) / 1000) / g.dur : 1;
      const gate = c.lv === 'easy' ? [0.55, 0.78, 0.92] : c.lv === 'hard' ? [0.3, 0.55, 0.78] : [0.42, 0.66, 0.86];
      const hitP = c.lv === 'easy' ? [0.25, 0.45, 0.65] : c.lv === 'hard' ? [0.55, 0.78, 0.92] : [0.4, 0.62, 0.8];
      const answer = (H.secret && H.secret.answer) || '';
      const wrongs = photoPool(g.photo ? g.photo.cat : 'random').map(p => p.name)
        .filter(n => hiveKey(n) !== hiveKey(answer));
      for (let gi = 0; gi < 3; gi++) {
        if (frac < gate[gi]) break;
        if (botDue(inst + ':pg-guess' + (gi + 1) + ':' + c.lv + ':' + bot.id,
            botDelay(0.4) + bi * (c.lv === 'easy' ? 2600 : c.lv === 'hard' ? 1100 : 1800))) {
          botAct(bot, 'answer', { text: botRoll(hitP[gi]) ? answer : (wrongs.length ? botPick(wrongs) : 'ما عرفتها') });
          break;
        }
        if (!botState().done[inst + ':pg-guess' + (gi + 1) + ':' + c.lv + ':' + bot.id]) break;
      }
      return;
    }
    if (g.mech === 'draw' || g.mech === 'forbidden') {
      // يخمّن من قائمة كلمات اللعبة، ويصيب باحتمال الصعوبة بعد تأخير
      const word = (H.secret && H.secret.word) || '';
      const bank = g.mech === 'draw' ? (D.BANKS.draw || []) : Object.keys(BOT_FORBIDDEN_CLUES);
      const wrongs = bank.filter(w => norm(w) !== norm(word));
      // لا يجاوب الكمبيوتر قبل ما يُرسم شيء واضح: زمن رسم معقول + ضربات
      // متعددة + طول خط + انتشار باللوحة، وكلها أشد في السهل. مفتاح الجدولة
      // يحمل الصعوبة فتغييرها وسط الجولة يعيد حساب الانتظار لا يطلقه فورًا.
      const d = c.draw;
      let ready = [false, false, false];
      if (g.mech === 'draw') {
        const m = botDrawMetrics(g);
        const clear = (wait, strokes, path, area) => m.elapsedMs >= wait && m.strokes >= strokes &&
          m.pts >= 12 && m.path >= path && m.area >= area;
        ready = [
          clear(d.waitMs, d.strokes, d.path, d.area),
          clear(d.waitMs * 1.8, d.strokes + 1, d.path * 1.7, d.area * 1.5),
          // أخيرًا بعد رسم حقيقي ووقت طويل حتى لا تعلق الجولة بلا تخمين
          m.elapsedMs >= Math.max(30000, d.waitMs * 3) && m.strokes >= 2 && m.path >= 500 && m.area >= 0.05
        ];
      } else {
        // كلمة وممنوعات: لا تخمين قبل تلميحات كافية بحسب الصعوبة
        const clues = (g.clues || []).length;
        ready = [clues >= d.clues, clues >= d.clues + 1, clues >= d.clues + 2];
      }
      for (let gi = 0; gi < 3; gi++) {
        if (!ready[gi]) break;
        if (botDue(inst + ':guess' + (gi + 1) + ':' + c.lv + ':' + bot.id,
            botDelay(0.55 + gi * 0.35) + bi * (c.lv === 'easy' ? 3000 : c.lv === 'hard' ? 1200 : 2000))) {
          const hit = botRoll(d.hit[gi]);
          botAct(bot, 'answer', { text: hit ? word : botPick(wrongs) });
          break;
        }
        if (!botState().done[inst + ':guess' + (gi + 1) + ':' + c.lv + ':' + bot.id]) break;
      }
      return;
    }
    if (submitted(bot.id)) return;
    if (!botDue(inst + ':ans:' + bot.id, botDelay())) return;
    const secret = H.secret || {};
    switch (g.mech) {
      case 'majority': case 'hivemind':
        botAct(bot, 'answer', { value: botCommonAnswer(g.prompt) }); break;
      case 'who': {
        const others = (g.participants || []).filter(id => id !== bot.id);
        const herd = others[botHash(inst) % others.length];
        botAct(bot, 'vote', { value: botRoll(c.lv === 'easy' ? 0.35 : c.lv === 'hard' ? 0.75 : 0.55) ? herd : botPick(others) });
        break;
      }
      case 'truthlie': {
        const lie = secret.lieIndex != null ? secret.lieIndex : 2;
        const value = botRoll(c.acc) ? lie : botPick([0, 1, 2].filter(i => i !== lie));
        botAct(bot, 'vote', { value });
        break;
      }
      case 'five': {
        const n = c.lv === 'easy' ? (botRoll(0.45) ? 1 : 2) : c.lv === 'medium' && botRoll(0.3) ? 2 : 3;
        botAct(bot, 'answer', { value: botListItems(g.prompt, n).join('، ') });
        break;
      }
      case 'closest': {
        const ans = Number(secret.answer) || 0;
        const err = c.lv === 'easy' ? 0.6 : c.lv === 'medium' ? 0.28 : 0.09;
        const value = Math.max(0, Math.round(ans * (1 + (Math.random() * 2 - 1) * err)));
        botAct(bot, 'answer', { value });
        break;
      }
      case 'auction': {
        const max = Number(g.auctionMax) || 100;
        const lo = c.lv === 'easy' ? 0.35 : c.lv === 'medium' ? 0.6 : 0.78;
        let bid = Math.round(max * (lo + Math.random() * (0.99 - lo)));
        bid = Math.max(1, Math.min(max, bid - bi * 3)); // إزاحة تقلل إلغاء التكرار
        botAct(bot, 'answer', { value: bid });
        break;
      }
      case 'emoji': {
        const ok = botRoll(c.acc);
        botAct(bot, 'answer', { value: { text: ok ? (secret.answer || '') :
          botPick(['قهوة', 'كبسة', 'مطر', 'بحر', 'شمس', 'كتاب']) } });
        break;
      }
      case 'photo':
        botAct(bot, 'answer', { value: botPhotoImage(g.prompt, bot) }); break;
      case 'lettertrap': {
        const banned = g.bannedLetter || '';
        let text = botTrapSentence(banned);
        if (botRoll(c.lv === 'easy' ? 0.3 : c.lv === 'medium' ? 0.12 : 0.04))
          text = text + ' ' + banned + banned; // زلة مقصودة أحيانًا بحسب الصعوبة
        botAct(bot, 'answer', { value: text });
        break;
      }
      default:
        botAct(bot, 'answer', { value: botCommonAnswer(g.prompt) });
    }
  });
}

// ---------- v46: حماس المجلس (تفاعلات، أفاتار، إنجازات، عجلة، تحدي يومي) ----------
// شخصيات عبدالله الـ16 (v54): صور خفيفة في avatars/، والبث معرّف فقط
const AVATARS = [
  { id:'panda', name:'باندا' }, { id:'dino', name:'ديناصور' },
  { id:'cat', name:'قطة' }, { id:'owl', name:'بومة' },
  { id:'fox', name:'ثعلب' }, { id:'robot', name:'روبوت' },
  { id:'star', name:'نجمة' }, { id:'octopus', name:'أخطبوط' },
  { id:'boy-blue', name:'ولد أزرق' }, { id:'boy-yellow', name:'ولد أصفر' },
  { id:'grandpa', name:'جد' }, { id:'grandma', name:'جدة' },
  { id:'gamer', name:'لاعب' }, { id:'girl-braids', name:'بنت الضفائر' },
  { id:'woman-glasses', name:'نظارة' }, { id:'girl-gamer', name:'لاعبة' },
];
// توافق رجعي: أفاتار SVG قديم محفوظ/مبثوث من جهاز قديم يُقابل أقرب شخصية
const LEGACY_AVATARS = { av1:'owl', av2:'star', av3:'fox', av4:'girl-braids', av5:'boy-blue',
  av6:'woman-glasses', av7:'dino', av8:'gamer', av9:'cat', av10:'robot', av11:'grandma', av12:'octopus' };
function normalizeAvatar(id) {
  if (AVATARS.some(a => a.id === id)) return id;
  return LEGACY_AVATARS[id] || '';
}
function avatarImg(id) {
  const a = AVATARS.find(x => x.id === normalizeAvatar(id)); if (!a) return '';
  return `<img class="avatar-img" src="avatars/${a.id}.webp?v=83" alt="" width="256" height="256" decoding="async" loading="lazy" onerror="this.remove()">`;
}
me.avatar = normalizeAvatar(me.avatar);
function playerAvatarHtml(p, cls) {
  if (p && normalizeAvatar(p.avatar))
    return `<span class="${cls || ''} avatar-ic" aria-hidden="true">${avatarImg(p.avatar)}</span>`;
  return `<span class="${cls || ''}" aria-hidden="true">${esc((p && p.emoji) || '🙂')}</span>`;
}
function buzz(pattern) { if (ui.muted) return; try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {} }
const sndPop = () => beep(920, .07);
const sndCorrect = () => { beep(784, .12); beep(1046, .18, .1); };
// --- تفاعلات حية: بث مباشر نحيف، لا حالة ولا إعادة رسم ---
const REACTIONS = ['😂','🔥','👏','😱','❤️','🎉'];
let lastReactSentAt = 0; const lastReactFrom = {}; let reactWindow = [];
function fxLayer() {
  let el = document.getElementById('fx-layer');
  if (!el) { el = document.createElement('div'); el.id = 'fx-layer'; el.setAttribute('aria-hidden', 'true'); document.body.appendChild(el); }
  return el;
}
function reactionBarHtml() {
  // v65: داخل تدفق الصفحة أعلى المحتوى دائمًا — لا عائم يغطي حقلًا أو كرتًا.
  if (!S || isSpectator() || ui.tv || ui.screen === 'home' || S.phase === 'lobby') return '';
  const open = !!ui.reactOpen;
  return `<div class="react-dock react-dock-inline ${open ? 'open' : ''}" data-react-dock>
    <button type="button" class="react-toggle" data-react-toggle onclick="MG.toggleReactions()" aria-expanded="${open}" aria-label="${open ? 'إغلاق التفاعلات' : 'فتح التفاعلات'}"><img class="react-toggle-img" src="icons/tab-reactions.webp?v=83" alt="" width="192" height="192" decoding="async" onerror="this.outerHTML='😂'"> تفاعلات <span class="react-chev" aria-hidden="true">${open ? '▾' : '▴'}</span></button>
    <div class="react-panel" data-react-panel role="group" aria-label="اختر تفاعلًا" ${open ? '' : 'hidden'}>${REACTIONS.map(e =>
      `<button type="button" class="react-btn" onclick="MG.react('${e}')" aria-label="إرسال تفاعل ${e}">${e}</button>`).join('')}</div>
  </div>`;
}
function setReactionsOpen(open) {
  ui.reactOpen = !!open;
  const dock = document.querySelector('[data-react-dock]');
  // شاشة الرسم v70: صف التفاعلات يُرسم شرطيًا، فالفتح/الإغلاق يحتاج إعادة رسم
  if (!dock || dock.classList.contains('draw-stage-react') || document.querySelector('[data-draw-stage]')) { render(); return; }
  dock.classList.toggle('open', ui.reactOpen);
  const panel = dock.querySelector('[data-react-panel]');
  if (panel) panel.hidden = !ui.reactOpen;
  const btn = dock.querySelector('[data-react-toggle]');
  if (btn) {
    btn.setAttribute('aria-expanded', String(ui.reactOpen));
    btn.setAttribute('aria-label', ui.reactOpen ? 'إغلاق التفاعلات' : 'فتح التفاعلات');
    const chev = btn.querySelector('.react-chev');
    if (chev) chev.textContent = ui.reactOpen ? '▾' : '▴';
  }
}
// لمس خارج لوحة التفاعلات أو تركيز حقل كتابة أو Escape يغلقها — بلا إعادة رسم
document.addEventListener('pointerdown', e => {
  if (ui.reactOpen && !(e.target && e.target.closest && e.target.closest('[data-react-dock]'))) setReactionsOpen(false);
}, true);
document.addEventListener('focusin', e => {
  if (ui.reactOpen && e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) setReactionsOpen(false);
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.reactOpen) setReactionsOpen(false); });
document.addEventListener('pointerdown', e => { if (typeof MG !== 'undefined' && MG.closePresenceOutside) MG.closePresenceOutside(e); }, true);
function sendReaction(e) {
  if (!REACTIONS.includes(e) || isSpectator() || !S) return;
  const now = Date.now();
  if (now - lastReactSentAt < 700) return; // حد معدل ضد الإغراق
  if (!channel || !connected) { toast('غير متصل — التفاعل ما وصل 📡'); return false; }
  lastReactSentAt = now;
  showReaction({ from: me.id, emoji: e, id: uid() });
  sndPop();
  achBump('reactions', 1);
  channel.send({ type: 'broadcast', event: 'react',
    payload: { from: me.id, emoji: e, id: uid() } }).catch(() => {});
  return true;
}
function showReaction(payload) {
  if (!payload || !REACTIONS.includes(payload.emoji) || !S) return;
  const p = (S.players || []).find(x => x.id === payload.from);
  if (!p) return; // مرسل غير مسجل لاعبًا (شاشة عرض/غريب) يُتجاهل
  const now = Date.now();
  if (payload.from !== me.id && now - (lastReactFrom[payload.from] || 0) < 650) return;
  reactWindow = reactWindow.filter(t => now - t < 1000);
  if (payload.from !== me.id && reactWindow.length >= 8) return; // سقف عام ضد إغراق بتدوير المرسل
  reactWindow.push(now);
  lastReactFrom[payload.from] = now;
  const layer = fxLayer();
  while (layer.children.length >= 18) layer.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'react-float';
  el.style.insetInlineStart = (6 + Math.random() * 78) + '%';
  el.innerHTML = `<span class="react-emoji">${payload.emoji}</span><span class="react-who">${playerAvatarHtml(p, 'react-avatar')} ${esc(p.name)}</span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
// --- كشف درامي: عدّ 3-2-1 مرة واحدة لكل جولة كشف ---
let revealFxKey = '', revealFxTimer = null, myScoreSeen = null; const seenGameInstances = new Set();
function checkRevealFx() {
  if (!S || isSpectator() && false) return;
  const g = S.game;
  const mine = (S.players || []).find(p => p.id === me.id);
  const myScore = mine ? mine.score : null;
  if (g && g.instanceId && g.sub !== 'reveal') seenGameInstances.add(g.instanceId);
  if (g && g.sub === 'reveal') {
    const key = (g.instanceId || g.id + ':' + g.round) + ':reveal';
    if (revealFxKey !== key) {
      const joinedMidReveal = g.instanceId && !seenGameInstances.has(g.instanceId) && revealFxKey === '';
      revealFxKey = key;
      if (!joinedMidReveal) {
        const gained = myScoreSeen != null && myScore != null && myScore > myScoreSeen;
        showRevealCountdown(gained);
        if (gained) { sndCorrect(); buzz([50, 40, 80]); }
      }
    }
  }
  if (myScore != null) myScoreSeen = myScore;
  if (S.phase === 'podium' || S.phase === 'tournament-podium') {
    if (ui._podiumBuzzKey !== S.phase + ':' + (S.lastGameId || '')) {
      ui._podiumBuzzKey = S.phase + ':' + (S.lastGameId || ''); buzz([70, 50, 70, 50, 140]);
    }
  } else ui._podiumBuzzKey = '';
}
function showRevealCountdown(gained) { if (revealFxTimer) clearTimeout(revealFxTimer);
  const layer = fxLayer();
  const old = layer.querySelector('.reveal-count'); if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'reveal-count'; el.setAttribute('aria-hidden', 'true');
  layer.appendChild(el);
  let n = 3;
  const step = () => {
    if (n === 0) { el.textContent = '🎉'; if (gained || isSpectator() || ui.tv) confetti();
      revealFxTimer = setTimeout(() => el.remove(), 300); return; }
    el.textContent = n; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    sndTick(); n--; revealFxTimer = setTimeout(step, 260);
  };
  step();
}
// --- عجلة لعبة عشوائية + إعادة سريعة ---
function availableGames(excludeId) {
  const ready = activePlayers().length;
  const all = [...D.GAMES, ...(S.generated || [])];
  const f = ui.filter;
  const q = gameSearchNorm(ui.gameSearch);
  let list = all.filter(g => (f === 'all' ? true : (g.filter || []).includes(f))
    && (!q || q.split(' ').every(w => gameSearchText(g).includes(w)))
    && ready >= (g.min || 1));
  if (excludeId && list.length > 1) list = list.filter(g => g.id !== excludeId);
  return list;
}
let wheelSpinning = false;
function spinWheel() {
  if (!amAnyHost() || !S || S.phase !== 'lobby' || wheelSpinning) return;
  const list = availableGames(S.selected);
  if (!list.length) return toast('ما فيه لعبة متاحة بعدد اللاعبين الحالي 🎲');
  wheelSpinning = true;
  const btn = document.querySelector('[data-wheel-btn]');
  if (btn) { btn.disabled = true; btn.textContent = '🎡 العجلة تدور...'; }
  const final = list[Math.floor(Math.random() * list.length)];
  let i = Math.floor(Math.random() * list.length), ticks = 0;
  const total = 16 + Math.floor(Math.random() * 6);
  const step = () => {
    const g = ticks >= total ? final : list[i++ % list.length];
    document.querySelectorAll('.game-card[data-game-id]').forEach(c =>
      c.classList.toggle('wheel-hit', c.dataset.gameId === g.id));
    const card = document.querySelector(`.game-card[data-game-id="${g.id}"]`);
    if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    sndTick();
    if (ticks++ >= total) {
      wheelSpinning = false;
      const stillOk = S && S.phase === 'lobby' && availableGames().some(x => x.id === final.id);
      if (!stillOk) { if (btn) { btn.disabled = false; btn.textContent = '🎡 لعبة عشوائية — دوّر العجلة'; }
        return toast('تغيّرت الغرفة أثناء الدوران — دوّر مرة ثانية 🎡'); }
      if (btn) { btn.disabled = false; btn.textContent = '🎡 لعبة عشوائية — دوّر العجلة'; }
      if (isHost) { S.selected = final.id; pushState(); }
      else MG.modSend('select-game', { gameId: final.id });
      toast(isHost ? `🎡 العجلة اختارت: ${final.icon} ${final.title} — اضغط ابدأ` : `🎡 العجلة اختارت: ${final.icon} ${final.title} — بانتظار المضيف الأساسي للبدء`);
      sndCorrect(); buzz(60);
      return;
    }
    setTimeout(step, 70 + ticks * 14); // تباطؤ تدريجي
  };
  step();
}
function hostRandomStart(excludeId) {
  if (!isHost || !S) return;
  const list = availableGames(excludeId).filter(g => g.id !== 'board');
  if (!list.length) return toast('ما فيه لعبة متاحة بعدد اللاعبين الحالي 🎲');
  const g = list[Math.floor(Math.random() * list.length)];
  S.selected = g.id;
  toast(`🎡 لعبة عشوائية: ${g.icon} ${g.title}`);
  startGame(g.id);
}
// --- إنجازات محلية حقيقية ---
const ACHIEVEMENTS = [
  { id:'first-game', icon:'🎲', name:'أول مجلس', desc:'العب أول لعبة', test:a => a.games >= 1 },
  { id:'first-win', icon:'🏆', name:'أول فوز', desc:'افز بلعبة', test:a => a.wins >= 1 },
  { id:'streak3', icon:'🔥', name:'ثلاثية نارية', desc:'3 انتصارات متتالية', test:a => a.bestStreak >= 3 },
  { id:'games5', icon:'🎮', name:'راعي المجلس', desc:'العب 5 ألعاب', test:a => a.games >= 5 },
  { id:'games15', icon:'👑', name:'ملك المجلس', desc:'العب 15 لعبة', test:a => a.games >= 15 },
  { id:'react10', icon:'😂', name:'روح المجلس', desc:'أرسل 10 تفاعلات', test:a => a.reactions >= 10 },
  { id:'daily3', icon:'📅', name:'مواظب', desc:'تحدي اليوم 3 أيام متتالية', test:a => a.dailyBest >= 3 },
  { id:'daily7', icon:'🌟', name:'نجم الأسبوع', desc:'تحدي اليوم 7 أيام متتالية', test:a => a.dailyBest >= 7 },
];
function achLoad() {
  const v = cachedParse('mg-ach', null);
  const a = Object.assign({ games:0, wins:0, streak:0, bestStreak:0, reactions:0, dailyBest:0, unlocked:{}, counted:[] },
    (v && typeof v === 'object') ? v : {});
  ['games','wins','streak','bestStreak','reactions','dailyBest'].forEach(k=>{ if(!Number.isFinite(a[k])) a[k]=0; });
  if (!a.unlocked || typeof a.unlocked !== 'object') a.unlocked = {};
  if (!Array.isArray(a.counted)) a.counted = [];
  return a;
}
function achSave(a) { try { localStorage.setItem('mg-ach', JSON.stringify(a)); } catch (e) {} }
function achCheck(a) {
  let changed = false;
  ACHIEVEMENTS.forEach(x => {
    if (!a.unlocked[x.id] && x.test(a)) {
      a.unlocked[x.id] = Date.now(); changed = true;
      setTimeout(() => { toast(`🏅 إنجاز جديد: ${x.icon} ${x.name}`); sndWin(); confetti(); buzz([60,40,100]); }, 350 + (achCheck._q=(achCheck._q||0)+1)*1600 - 1600); setTimeout(()=>{achCheck._q=Math.max(0,(achCheck._q||1)-1)}, 350 + achCheck._q*1600);
    }
  });
  return changed;
}
function achBump(field, by) {
  if (isSpectator()) return;
  const a = achLoad(); a[field] = (a[field] || 0) + by; achCheck(a); achSave(a);
}
let achPodiumKey = '';
setInterval(() => { if (!S || !['podium','board-podium'].includes(S.phase)) achPodiumKey = ''; }, 1000);
function checkPodiumAchievements(isBoard) {
  if (!S || isSpectator()) return;
  const key = (S.sessionId || S.code) + ':' + S.phase + ':' + (S.lastGameId || '') + ':' +
    S.players.map(p => p.id + '=' + p.score).join(',');
  if (achPodiumKey === key) return; achPodiumKey = key;
  const a = achLoad();
  if (a.counted.includes(key)) { achPodiumKey = key; return; } // تحديث الصفحة لا يعيد الاحتساب
  a.counted.push(key); if (a.counted.length > 60) a.counted = a.counted.slice(-60);
  // الفوز من مكسب هذه اللعبة وحدها (تفصيل نقاطها) لا المجموع التراكمي
  const gain = p => (p.score || 0) - ((S.gameStartScores && S.gameStartScores[p.id]) || 0);
  const gains = S.players.map(p => gain(p));
  const myGain = gain(me), maxGain = Math.max(0, ...gains);
  const iWon = !isBoard && myGain > 0 && myGain === maxGain && gains.filter(x=>x===maxGain).length === 1;
  a.games++;
  if (iWon) { a.wins++; a.streak++; a.bestStreak = Math.max(a.bestStreak, a.streak); }
  else a.streak = 0;
  achCheck(a); achSave(a);
}
function achievementsHtml() {
  const a = achLoad();
  const got = ACHIEVEMENTS.filter(x => a.unlocked[x.id]).length;
  return `<section class="card ach-card" aria-label="إنجازاتك">
    <div class="row" style="justify-content:space-between"><h3 style="margin:0">🏅 إنجازاتي</h3>
    <span class="badge amber"><span class="num">${got}</span> من <span class="num">${ACHIEVEMENTS.length}</span></span></div>
    <div class="ach-row">${ACHIEVEMENTS.map(x => `<div class="ach-item ${a.unlocked[x.id] ? 'got' : 'locked'}" title="${esc(x.desc)}">
      <span class="ach-icon">${a.unlocked[x.id] ? x.icon : '🔒'}</span><span>${x.name}</span><small>${x.desc}</small></div>`).join('')}</div>
  </section>`;
}
// --- تحدي اليوم: سؤال حتمي بتاريخ الرياض، مرة باليوم، سلسلة محفوظة ---
function riyadhDateKey(d) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Riyadh', year:'numeric', month:'2-digit', day:'2-digit' }).format(d || new Date()); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
function dailyQuestion() {
  const bank = D.DAILY || [];
  if (!bank.length) return null;
  const key = riyadhDateKey();
  let h = 2166136261; for (const c of key) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0;
  return { key, q: bank[h % bank.length] };
}
function dailyState() {
  const v = cachedParse('mg-daily', null);
  return Object.assign({ lastDay:'', streak:0, best:0, answered:{} }, (v && typeof v === 'object') ? v : {});
}
function dailyChallengeHtml() {
  const dq = dailyQuestion(); if (!dq) return '';
  const st = dailyState();
  const done = st.answered[dq.key];
  return `<section class="card daily-card" aria-label="تحدي اليوم">
    <div class="row" style="justify-content:space-between"><h3 style="margin:0">📅 تحدي اليوم</h3>
    <span class="badge amber">🔥 سلسلة <span class="num">${(st.lastDay===dq.key||st.lastDay===riyadhDateKey(new Date(Date.now()-86400000))) ? (st.streak||0) : 0}</span> يوم</span></div>
    <p class="daily-q">${esc(dq.q.q)}</p>
    ${done ? `<p class="center daily-done">${done.correct ? '✅ أحسنت! إجابتك صحيحة' : '❌ ما ضبطت اليوم'} — الجواب: <b>${esc(dq.q.choices[dq.q.a])}</b><br>
      <span class="muted small">تحدي جديد بكرة بتوقيت الرياض 🌙</span></p>`
    : `<div class="daily-choices">${dq.q.choices.map((c, i) =>
        `<button class="btn ghost daily-choice" onclick="MG.dailyAnswer(${i},'${dq.key}')">${esc(c)}</button>`).join('')}</div>`}
  </section>`;
}
function answerDaily(i, forKey) {
  const dq = dailyQuestion(); if (!dq) return;
  if (forKey && forKey !== dq.key) { render(); return toast('بدأ تحدي يوم جديد 📅'); }
  const st = dailyState();
  if (st.answered[dq.key]) return;
  const correct = i === dq.q.a;
  const yest = riyadhDateKey(new Date(Date.now() - 86400000));
  st.streak = st.lastDay === yest ? (st.streak || 0) + 1 : 1;
  st.best = Math.max(st.best || 0, st.streak);
  st.lastDay = dq.key;
  st.answered[dq.key] = { i, correct, at: Date.now() };
  const keys = Object.keys(st.answered).sort();
  while (keys.length > 60) delete st.answered[keys.shift()];
  try { localStorage.setItem('mg-daily', JSON.stringify(st)); } catch (e) {}
  const a = achLoad(); a.dailyBest = Math.max(a.dailyBest || 0, st.best); achCheck(a); achSave(a);
  if (correct) { sndCorrect(); confetti(); buzz([50,40,90]); } else { sndBan(); buzz(90); }
  render();
}

window.MG = {
  setName(v) { me.name = v; },
  toggleEmojiPicker() { ui.emojiOpen = !ui.emojiOpen; render(); },
  openIdentity() { ui.identityOpen = true; renderSheet(); },
  closeIdentity() { ui.identityOpen = false; renderSheet(); },
  toggleHomeGames() { ui.homeGamesOpen = !ui.homeGamesOpen; render();
    if (ui.homeGamesOpen) requestAnimationFrame(() => { const el = document.querySelector('.home-games');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); },
  toggleHomeDaily() { ui.homeDailyOpen = !ui.homeDailyOpen; render(); },
  previewHomeGame(id) { if (!gameDef(id)) return; ui.homePreview = id; renderSheet(); },
  closeHomePreview() { ui.homePreview = null; renderSheet(); },
  setEmoji(e) { me.emoji = e; ui.emojiOpen = false; saveIdentity();
    if (ui.identityOpen) { ui.identityOpen = false; renderSheet(); } render(); },
  setAvatar(id) { me.avatar = AVATARS.some(a => a.id === id) ? id : ''; saveIdentity(); sndPop();
    if (ui.identityOpen) { ui.identityOpen = false; renderSheet(); }
    if (S && !isSpectator()) { const p = myPlayer(); if (p) p.avatar = me.avatar;
      if (isHost) pushState(); else sendAct('join', { name: me.name, emoji: me.emoji, avatar: me.avatar || '', role: 'player' }); }
    render(); },
  react(e) { if (sendReaction(e)) setReactionsOpen(false); },
  toggleReactions() { setReactionsOpen(!ui.reactOpen); },
  toggleRoomCode(show) { ui.codeShownFor = show && S ? S.code : ''; if (!show) ui.showQr = false; render(); },
  navGo(tab) {
    if (!S || isSpectator() || ui.tv) return;
    if (S.phase === 'lobby') {
      // شاشة منفصلة لكل تبويب: تبديل فوري بلا تمرير ولا إعادة رسم
      ui.moreOpen = false; ui.reactOpen = false; ui.navTab = tab;
      applyNavDom();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    // تتويج: التفاعلات لوحة عائمة، والمزيد قائمة الهيدر، واللوبي/الألعاب رجوع فوري
    if (tab === 'react') { setReactionsOpen(!ui.reactOpen); applyNavDom(); return; }
    if (tab === 'more') { ui.moreOpen = !ui.moreOpen; render(); return; }
    ui.moreOpen = false; ui.reactOpen = false;
    if (tab === 'standings') { ui.navTab = 'standings'; render(); window.scrollTo({ top: 0, behavior: 'instant' }); return; }
    ui._navIntent = tab === 'games' ? 'games' : 'lobby';
    if (amAnyHost()) { if (isHost) goToLobby(); else this.modSend('go-lobby'); }
    else { ui._navIntent = null; toast('المضيف يرجع بكم للوبي — خلكم في الغرفة 🎉'); }
  },
  setGameSearch(v) {
    ui.gameSearch = String(v || '');
    const clear = document.querySelector('[data-search-clear]');
    if (clear) clear.hidden = !ui.gameSearch;
    if (ui._searchRaf) return; // دفعة أحرف واحدة = تحديث شبكة واحد بالإطار التالي
    ui._searchRaf = requestAnimationFrame(() => {
      ui._searchRaf = null;
      const grid = document.querySelector('[data-games-grid]');
      if (grid && S) grid.innerHTML = gamesGridHtml(shownGames()); else if (S) render();
    });
  },
  clearGameSearch() {
    ui.gameSearch = '';
    const input = document.getElementById('game-search');
    if (input) { input.value = ''; input.focus({ preventScroll: true }); }
    const grid = document.querySelector('[data-games-grid]');
    if (grid && S) grid.innerHTML = gamesGridHtml(shownGames()); else if (S) render();
    const clear = document.querySelector('[data-search-clear]');
    if (clear) clear.hidden = true;
  },
  toggleFocus() {
    ui.focusMode = !ui.focusMode;
    try { localStorage.setItem('mg-focus', ui.focusMode ? '1' : '0'); } catch (e) {}
    render();
    toast(ui.focusMode ? '🎯 وضع التركيز شغال — الكود واللاعبون والألعاب بس' : 'رجع كل شيء كما كان 🎲');
  },
  toggleSeasonal() {
    ui.seasonOff = !ui.seasonOff;
    try { localStorage.setItem('mg-season-off', ui.seasonOff ? '1' : '0'); } catch (e) {}
    applySeasonal(); render();
    const s = seasonalTheme();
    toast(ui.seasonOff ? 'أُوقف الثيم الموسمي على هذا الجهاز' : (s ? s.icon + ' ' + s.label + ' شغال' : 'الثيم الموسمي شغال — يظهر بمواسمه'));
  },
  seasonalTheme(d) { return seasonalTheme(d ? new Date(d) : undefined); },
  openRoomCode() { if (!S) return; ui.codeShownFor = S.code; if (S.phase === 'lobby') ui.navTab = 'lobby'; render(); window.scrollTo({ top: 0, behavior: 'instant' }); },
  spinWheel() { spinWheel(); },
  rematch() { if (!S || !['podium','board-podium'].includes(S.phase)) return; if (isHost && S.lastGameId) startGame(S.lastGameId); else if (amAnyHost()) this.modSend('rematch'); },
  randomStart() { if (!S || !['podium','board-podium'].includes(S.phase)) return; if (isHost) hostRandomStart(S.lastGameId); else if (amAnyHost()) this.modSend('random-start', { exclude: S.lastGameId }); },
  dailyAnswer(i, k) { answerDaily(i, k); },
  setCode(v) { ui.code = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); },
  setHomeFilter(f) {
    ui.homeFilter = gameCatKeys().includes(f) ? f : 'all';
    document.querySelectorAll('[data-home-filter]').forEach(b => {
      const on = b.dataset.homeFilter === ui.homeFilter;
      b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on));
    });
    const grid = document.querySelector('[data-home-games]');
    if (grid) grid.innerHTML = homeGamesHtml(); else render();
  },
  toggleQr() { ui.showQr = !qrVisible(); render(); },
  async pasteCode() {
    const input = document.getElementById('code-in');
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error('no-clipboard');
      const code = extractRoomCode(await navigator.clipboard.readText());
      if (!code) { notice('ما لقيت كود غرفة في المنسوخ — الصقه يدويًا في الحقل'); if (input) input.focus(); return; }
      ui.code = code; if (input) { input.value = code; input.focus(); }
      notice('تم لصق كود الغرفة ✅ اضغط دخول');
    } catch (e) {
      if (input) { input.focus(); input.select && input.select(); }
      notice('الصق الكود يدويًا في الحقل 📋');
    }
  },
  async scanQr() {
    if (!canScanQr()) { MG.pasteCode(); return; }
    let stream = null, stopped = false;
    const overlay = document.createElement('div');
    overlay.className = 'scan-overlay'; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-label', 'مسح رمز QR');
    overlay.innerHTML = '<div class="scan-box"><h2>📷 وجّه الكاميرا لرمز QR</h2><video class="scan-video" playsinline muted></video><button class="btn ghost big" type="button">إلغاء</button></div>';
    document.body.appendChild(overlay);
    const close = () => { stopped = true; if (stream) stream.getTracks().forEach(t => t.stop()); overlay.remove(); };
    overlay.querySelector('button').onclick = close;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      const video = overlay.querySelector('video'); video.srcObject = stream; await video.play();
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      while (!stopped) {
        const codes = await detector.detect(video).catch(() => []);
        const code = codes && codes[0] ? extractRoomCode(codes[0].rawValue) : '';
        if (code) {
          ui.code = code; close();
          const input = document.getElementById('code-in'); if (input) input.value = code;
          notice('تم مسح الكود ✅ اضغط دخول'); return;
        }
        await new Promise(r => setTimeout(r, 180));
      }
    } catch (e) { close(); notice('تعذر فتح الكاميرا — الصق الكود بدلًا منها 📋'); MG.pasteCode(); }
  },
  create: createRoom, createBots() { createRoom(3); }, join: joinRoom,
  addBot() { if (amAnyHost()) this.modSend('add-bot', {}); },
  removeBot(pid) { if (amAnyHost()) this.modSend('remove-bot', { pid }); },
  setBotLevel(level) { if (amAnyHost()) this.modSend('set-bot-level', { level }); },
  setHomeBotLevel(level) { if (!['easy','medium','hard'].includes(level)) return; ui.botLevel = level; try { localStorage.setItem('mg-bot-level', level); } catch (e) {} render(); }, joinDisplay() { joinDisplay(); },
  leaveDisplay() { leaveRoom(); },
  fullscreen() { toggleFullscreen(); },
  retryRender() { renderError = null; render(); renderSheet(); },
  errorBackLobby() {
    renderError = null; ui.moreOpen = false;
    if (isHost && S) { try { goToLobby(); return; } catch (e) { console.error('[majlis] تعذر الرجوع للوبي', e); } }
    render();
  },
  openTv() { window.open(tvLink(), '_blank', 'noopener'); },
  copyTv() { copyText(tvLink(), 'تم نسخ رابط شاشة التلفزيون 📺'); },
  leave() { ui.moreOpen = false; leaveRoom(); },
  copyCode() { copyText(S.code, 'تم نسخ الكود ✅'); },
  copyInvite() { copyText(inviteLink(), 'تم نسخ رابط الدعوة ✅'); },
  toggleMute() { ui.muted = !ui.muted; localStorage.setItem('mg-muted', ui.muted ? '1' : '0'); render(); },
  toggleTv() { if (isSpectator()) return; ui.tv = !ui.tv; ui.moreOpen = false; render(); },
  toggleMore() {
    if (S && S.phase === 'lobby' && !ui.tv && !isSpectator()) { this.navGo(ui.navTab === 'more' ? 'lobby' : 'more'); return; }
    ui.moreOpen = !ui.moreOpen; render();
  },
  togglePresence() { ui.presenceOpen = !ui.presenceOpen; render(); },
  closePresenceOutside(ev) {
    if (!ui.presenceOpen) return;
    if (ev && ev.target && ev.target.closest && ev.target.closest('.presence-wrap')) return;
    ui.presenceOpen = false; render();
  },
  toggleGamesView() {
    ui.gamesView = ui.gamesView === 'list' ? 'grid' : 'list';
    try { localStorage.setItem('mg-games-view', ui.gamesView); } catch (e) {}
    const grid = document.querySelector('[data-games-grid]');
    if (grid && S) {
      grid.className = 'games lobby-games view-' + ui.gamesView;
      grid.innerHTML = gamesGridHtml(shownGames());
      const btn = document.querySelector('[data-view-toggle]');
      if (btn) btn.textContent = ui.gamesView === 'list' ? '▦ شبكة 2×2' : '☰ قائمة أفقية';
    } else render();
  },
  setTheme(t) {
    if (!['majlis','oled','derby'].includes(t)) return;
    ui.theme = t;
    try { localStorage.setItem('mg-theme', t); } catch (e) {}
    if (S && ui.screen !== 'home') document.body.dataset.theme = t;
    render();
  },
  closeMore() {
    if (S && S.phase === 'lobby' && !ui.tv && !isSpectator()) { this.navGo('lobby'); return; }
    ui.moreOpen = false; render();
  },
  openAuth() { ui.moreOpen = false; ui.authOpen = true; ui.authMsg = ''; renderSheet(); render(); },
  closeAuth() { ui.authOpen = false; ui.authPassword = ''; ui.authShowPass = false; renderSheet(); },
  setAuthTab(t) { ui.authTab = t === 'signup' ? 'signup' : 'login'; ui.authMsg = ''; renderSheet(); },
  authEmailInput(v) { ui.authEmail = v; },
  authNameInput(v) { ui.authName = v; },
  authPassInput(v) { ui.authPassword = v; },
  toggleAuthPass() {
    const el = document.getElementById('auth-password');
    if (el) ui.authPassword = el.value;
    ui.authShowPass = !ui.authShowPass; renderSheet();
    const el2 = document.getElementById('auth-password'); if (el2) el2.focus();
  },
  async submitAuth() {
    const emailEl = document.getElementById('auth-email');
    const passEl = document.getElementById('auth-password');
    const nameEl = document.getElementById('auth-name');
    if (emailEl) ui.authEmail = emailEl.value;
    if (passEl) ui.authPassword = passEl.value;
    if (nameEl) ui.authName = nameEl.value;
    ui.authEmail = String(ui.authEmail || '').trim();
    const signup = ui.authTab === 'signup';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ui.authEmail)) {
      ui.authMsg = 'اكتب بريدًا إلكترونيًا صحيحًا ✉️'; renderSheet(); return;
    }
    if (!ui.authPassword || ui.authPassword.length < 6) {
      ui.authMsg = 'كلمة المرور لازم تكون ٦ أحرف على الأقل'; renderSheet(); return;
    }
    if (!ensureSb()) { ui.authMsg = 'تعذر الاتصال بخدمة الدخول — العب كضيف وجرّب لاحقًا 🎲'; renderSheet(); return; }
    ui.authBusy = true; ui.authMsg = ''; renderSheet();
    try {
      if (signup) {
        const displayName = String(ui.authName || '').trim() || me.name || '';
        const { data, error } = await sb.auth.signUp({ email: ui.authEmail, password: ui.authPassword,
          options: { data: { display_name: displayName },
            emailRedirectTo: window.location.origin + '/auth/callback' } });
        if (error) throw error;
        // بريد مسجل مسبقًا مع تأكيد البريد: Supabase يرجع مستخدمًا بلا هويات
        if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          ui.authTab = 'login';
          ui.authMsg = 'هذا البريد مسجل مسبقًا — سجل دخولك بكلمة المرور';
        } else if (data && data.session) {
          if (displayName && !me.name) { me.name = displayName; saveIdentity(); }
          ui.authOpen = false; ui.authPassword = ''; renderSheet();
          // onAuthStateChange يتولى بطاقة الحساب ودمج السجل والحزم
        } else {
          ui.authTab = 'login';
          ui.authMsg = 'أنشأنا حسابك 🎉 أكّد بريدك من الرابط اللي وصلك، ثم سجل دخولك هنا';
        }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email: ui.authEmail, password: ui.authPassword });
        if (error) throw error;
        ui.authOpen = false; ui.authPassword = ''; renderSheet();
        // onAuthStateChange يتولى بطاقة الحساب ودمج السجل والحزم
      }
    } catch (e) {
      ui.authMsg = authPasswordErrorMsg(e, signup);
    }
    ui.authBusy = false; renderSheet(); render();
  },
  async saveNewPass() {
    const pw = String((document.getElementById('auth-password') || {}).value || '');
    if (pw.length < 6) { ui.authMsg = 'كلمة المرور لازم تكون ٦ أحرف على الأقل'; renderSheet(); return; }
    if (!ensureSb()) { ui.authMsg = 'تعذر الاتصال — جرّب لاحقًا'; renderSheet(); return; }
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) { ui.authMsg = 'تعذر حفظ كلمة المرور — اطلب رابط استعادة جديدًا'; renderSheet(); return; }
    ui.authRecovery = false; ui.authOpen = false; ui.authMsg = ''; renderSheet(); render();
    notice('تم تحديث كلمة مرورك ✅ أهلًا بعودتك');
  },
  async forgotPass() {
    const email = String((document.getElementById('auth-email') || {}).value || ui.authEmail || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { ui.authMsg = 'اكتب بريدك أولًا ثم اضغط نسيت كلمة المرور'; renderSheet(); return; }
    if (!ensureSb()) { ui.authMsg = 'تعذر الاتصال بخدمة الدخول — جرّب لاحقًا'; renderSheet(); return; }
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + '/auth/callback' });
    ui.authMsg = error ? 'تعذر إرسال رابط الاستعادة — جرّب بعد شوي' : 'أرسلنا رابط استعادة كلمة المرور إلى بريدك ✉️';
    renderSheet();
  },
  async resendConfirm() {
    const email = String((document.getElementById('auth-email') || {}).value || ui.authEmail || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { ui.authMsg = 'اكتب بريدك أولًا ثم اضغط إعادة الإرسال'; renderSheet(); return; }
    if (!ensureSb() || !sb.auth.resend) { ui.authMsg = 'تعذر الاتصال بخدمة الدخول — جرّب لاحقًا'; renderSheet(); return; }
    const { error } = await sb.auth.resend({ type: 'signup', email,
      options: { emailRedirectTo: window.location.origin + '/auth/callback' } });
    ui.authMsg = error ? 'تعذر إعادة الإرسال — جرّب بعد شوي' : 'أعدنا إرسال رابط تأكيد البريد ✉️';
    renderSheet();
  },
  async signOut() {
    ui.moreOpen = false;
    abortCloud(); clearTimeout(cloudFlushTimer); cloudFlushTimer = null;
    clearTimeout(cloudRetryTimer); cloudRetryTimer = null; clearTimerRef('cloudKick');
    try { if (ensureSb()) await sb.auth.signOut(); } catch (e) {}
    authUser = null; authProfile = null; cloudState = 'guest';
    notice('سجلت خروجك — بياناتك المحلية باقية وتقدر تلعب كضيف 🎲');
    render();
  },
  syncNow() { ui.moreOpen = false; if (authUser) syncCloud(); render(); },
  setSeason(k) { ui.season = k; render(); },
  setTourneyGames(n) { ui.tourneyGames = n; render(); },
  startTournament() { if (isHost) startTournament(ui.tourneyGames); },
  endTournament() { if (isHost && confirm('إنهاء بطولة المجلس الحالية؟')) endTournament(); },
  finishTournament() { if (!isHost) return; S.tournament = null; goToLobby(); },
  setCardTarget(v) { ui.cardTarget = v; },
  useCard(kind, targetId, btn) { if (kind !== 'double' && ui.cardTarget) targetId = ui.cardTarget;
    const orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ...'; }
    sendActReliable('card', { kind, targetId }, 'card:' + kind + ':' + Date.now()).then(ok => {
      // عند الرفض/الفشل لا يبقى الزر ميتًا: إعادة الرسم من الحالة تحسم، وهذا احتياط
      setTimeout(() => { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = orig; } render(); }, ok ? 1200 : 0);
      if (!ok) toast('تعذر إرسال البطاقة — حاول مجددًا');
    });
  },
  rejoinSaved() { const sv = savedRoom(); if (!sv) return; ui.code = sv.code; joinRoom(); },
  restoreHost() { restoreHostRoom(); },
  dropConnection() { if (channel) channel.unsubscribe(); },
  setFilter(f) {
    ui.filter = gameCatKeys().includes(f) ? f : 'all';
    const grid = document.querySelector('[data-games-grid]');
    if (!grid || !S) { render(); return; }
    document.querySelectorAll('[data-filter]').forEach(b => {
      const on = b.dataset.filter === ui.filter;
      b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on));
    });
    grid.innerHTML = gamesGridHtml(shownGames());
  },
  selectGame(id) {
    if (!amAnyHost()) { toast('اختيار اللعبة عند المضيفين 👑'); return; }
    if (!isHost) { this.modSend('select-game', { gameId: id }); if (!ui.hideBrief) { ui.briefFor = id; render(); renderSheet(); } return; }
    S.selected = id;
    if (!ui.hideBrief) ui.briefFor = id; // قبل الرسم: لا نسخة إعدادات باللوبي خلف النافذة
    pushState();
    if (!ui.hideBrief) renderSheet();
  },
  closeBrief() { ui.briefFor = null; renderSheet(); render(); }, // إغلاق النافذة يعيد بطاقة الإعدادات للوبي مرة واحدة
  toggleHideBrief(v) { ui.hideBrief = v; },
  startFromBrief() { const id = ui.briefFor; ui.briefFor = null; renderSheet(); if (isHost) startGame(id); else if (amAnyHost()) this.modSend('start-game', { gameId: id }); },
  startSelected() { if (isHost) startGame(S.selected); else if (amAnyHost()) this.modSend('start-game', { gameId: S.selected }); },
  setRounds(n) { if (isHost) { S.rounds = n; pushState(); } else if (amAnyHost()) this.modSend('set-rounds', { n }); },
  toggleCoHost(pid) {
    if (!isHost || !S || pid === S.hostId || !playerById(pid) || isBotId(pid)) return;
    S.coHosts = coHostIds();
    if (S.coHosts.includes(pid)) S.coHosts = S.coHosts.filter(id => id !== pid);
    else {
      if (S.coHosts.length >= 4) return toast('الحد الأقصى ٥ مضيفين بالإجمال');
      S.coHosts.push(pid);
    }
    pushState(); scheduleHostSync(true);
    toast(S.coHosts.includes(pid) ? 'صار مضيفًا مساعدًا 🛡️' : 'أُزيل من المساعدين');
  },
  modSend(action, extra) {
    const g = S && S.game;
    sendAct('mod', { action, actionId: uid() + '-' + Date.now().toString(36),
      roundId: g ? (g.roundId || g.instanceId || '') : '', ...(extra || {}) });
  },
  resyncRoom() { if (amAnyHost()) { this.modSend('resync'); toast('طلبنا إعادة مزامنة الغرفة 🔄'); } },
  skipTurn() { if (amAnyHost() && confirm('تجاوز الدور/الجولة العالقة الآن؟')) this.modSend('skip'); },
  approveRound() { if (amAnyHost()) this.modSend('approve'); },
  acceptGuess(pid, btn) {
    if (!amAnyHost() || !btn) return;
    this.modSend('accept-guess', { pid, text: btn.dataset.guessText || '' });
  },
  kick(pid) {
    if (!amAnyHost() || !S || pid === S.hostId || pid === me.id) return;
    if (!confirm('طرد هذا اللاعب من الغرفة؟')) return;
    this.modSend('kick', { pid });
  },
  cleanupAbsent() {
    if (!amAnyHost() || !S) return;
    const absent = S.players.filter(p => p.online === false && p.id !== S.hostId);
    if (!absent.length) return toast('ما فيه غائبون لتنظيفهم');
    if (!confirm('إزالة ' + absent.length + ' لاعب غائب من القائمة؟ يقدرون يرجعون بنفس الكود.')) return;
    this.modSend('cleanup');
    toast('نُظّف الغائبون 🧹');
  },
  resetScores() {
    if (!isHost) return;
    if (!confirm('إعادة ضبط نقاط كل اللاعبين والفرق إلى صفر؟ هذا لا يمكن التراجع عنه.')) return;
    S.scoreLedger = []; S.gameLedgers = {}; S.scoreBreakdown = []; S.prevRanks = {};
    if (S.tournament) { S.tournament.ledger = []; S.tournament.scores = {};
      S.players.forEach(p => initTournamentPlayer(p.id)); }
    if (H) H.tournSeenEntryIds = [];
    if (S.activeRoundSnapshot && S.activeRoundSnapshot.board) {
      S.activeRoundSnapshot.board.ledger = [];
      S.activeRoundSnapshot.board.teams.forEach(t => t.score = 0);
    }
    if (S.board) S.board.ledger = [];
    rebuildScoresFromLedger();
    pushState(); toast('تمت إعادة ضبط النقاط');
  },
  generate() { if (isHost) generateGame(); },
  regen() { if (isHost) generateGame(); },
  saveGen() { if (!isHost) return; const g = S.generated.find(x => x.id === ui.briefFor); if (g) { g.saved = true; pushState(); renderSheet(); toast('حُفظت في قائمة الغرفة 💾'); } },
  draft(v, id) { ui.draft = v; if (id) answerLocal.values[id] = v; },
  answerInput(id, v) {
    answerLocal.values[id] = v; ui.draft = v;
    const g = S && S.game;
    if (id === 'ans-in' && g && ['lettertrap','hivemind'].includes(g.mech) && g.sub === 'play' && !g.submitted.includes(me.id)) {
      clearTimeout(answerLocal._trapDraftTimer);
      const scheduled = String(v || '').trim().slice(0, 220);
      answerLocal._trapDraftTimer = setTimeout(() => {
        const gg = S && S.game;
        if (gg && ['lettertrap','hivemind'].includes(gg.mech) && gg.sub === 'play' && scheduled &&
            String(answerLocal.values[id] || '').trim() === scheduled)
          sendAct('answer', { value: scheduled, draft: true });
      }, 900); // مسودة صامتة: انتهاء الوقت لا يضيّع جملة مكتوبة لم تُرسل
    }
  },
  // إرسال متفائل موحّد: إفراغ فوري + «تم الإرسال» محليًا + بقاء التركيز،
  // والإرسال الفعلي بالخلفية بحارس تكرار وtimeout وretry دون فقدان النص عند الفشل
  submitAnswerBar(id) {
    if (isSpectator() || !S) return;
    const gg0 = S.game;
    if (gg0 && gg0.participants && !gg0.participants.includes(me.id) && id !== 'board-ans')
      return toast('تتفرج هذه الجولة وتدخل من التالية 👀');
    syncAnswerContext();
    const el = document.getElementById(id);
    const raw = String((el && el.value) || answerLocal.values[id] || ui.draft || '').trim();
    if (!raw) return toast(id === 'guess-in' ? 'اكتب تخمينك أولًا' : 'اكتب إجابتك أولًا');
    if (id === 'ans-in' && S.game && ['auction','closest'].includes(S.game.mech)) {
      const num = Number(raw.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
      if (!Number.isInteger(num) || (S.game.mech === 'auction' && (num < 1 || num > (S.game.auctionMax || 100))))
        return toast(S.game.mech === 'auction' ? `العرض لازم رقم صحيح من ١ إلى ${S.game.auctionMax || 100} 💰` : 'اكتب رقمًا صحيحًا كاملًا 🎯');
    }
    const isHot = id === 'ans-in' && S.game && S.game.mech === 'hotpotato';
    // العدّاد: الحارس مربوط بالدور — نفس الكلمة بدور لاحق تصل المضيف ليحكم (مكررة تُرفض)
    const dedupeKey = answerLocal.ctx + '|' + id + '|' + (isHot && S.game.hot ? S.game.hot.turnId + '|' : '') + norm(raw);
    if (answerLocal.lastKey[id] === dedupeKey) { // نفس النص/الدور: لا تكرار
      if (!isHot) setAnswerSent(id, 'تم الإرسال ✅'); // العدّاد: الحالة الحالية (تحقق/قبول) كما هي
      if (el) { el.value = ''; el.focus({ preventScroll: true }); }
      return;
    }
    answerLocal.lastKey[id] = dedupeKey; answerLocal.sentAt = Date.now();
    // تفاؤليًا فورًا قبل أي شبكة — إلا العدّاد: قبوله عند المضيف، فلا «تم الإرسال» قبله
    answerLocal.values[id] = ''; ui.draft = '';
    if (el) { el.value = ''; el.focus({ preventScroll: true }); }
    if (isHot) {
      answerLocal.pending[id] = { text: raw, turnId: S.game.hot ? S.game.hot.turnId : '',
        baseCount: ((S.game.hot && S.game.hot.answers) || []).length };
      setAnswerSent(id, 'جارٍ التحقق من إجابتك… ⏳');
    } else setAnswerSent(id, id === 'board-ans' ? 'تم الإرسال سرًا ✅🔒' : 'تم الإرسال ✅');
    let type, data;
    if (id === 'ans-in') {
      const g = S.game; if (!g) return;
      const rawNum = raw.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
      if (g.mech === 'hotpotato') { type = 'hot-answer'; data = { text: raw, turnId: g.hot ? g.hot.turnId : '' }; }
      else { type = 'answer'; data = { value: g.mech === 'emoji' ? { text: raw } : (['closest','auction'].includes(g.mech) ? rawNum : raw) }; }
      if (!isHost && g.mech !== 'hotpotato' && !g.submitted.includes(me.id)) g.submitted.push(me.id); // عدّاد متفائل بلا إعادة رسم
    } else if (id === 'guess-in') { type = 'answer'; data = { text: raw }; }
    else if (id === 'clue-in') { priv['clue-error'] = null; type = 'clue'; data = { text: raw }; }
    else if (id === 'board-ans') { type = 'board-answer'; data = { text: raw }; }
    else return;
    sendActReliable(type, data, dedupeKey).then(ok => {
      if (ok) return;
      // فشل بعد كل المحاولات: أعد النص للحقل حتى لا تضيع الإجابة، واسمح بإعادة الإرسال
      if (answerLocal.lastKey[id] === dedupeKey) delete answerLocal.lastKey[id];
      delete answerLocal.pending[id];
      const el2 = document.getElementById(id);
      if (el2 && !el2.value) { el2.value = raw; answerLocal.values[id] = raw; }
      setAnswerSent(id, 'تعذر الإرسال — نصك محفوظ، تحقق من الاتصال وحاول مجددًا');
    });
  },
  submitAnswer() { this.submitAnswerBar('ans-in'); },
  vote(v, btn) {
    if (isSpectator() || !S || !S.game || S.game.submitted.includes(me.id)) return;
    if (S.game.participants && !S.game.participants.includes(me.id))
      return toast('تتفرج هذه الجولة وتدخل من التالية 👀');
    // تفاؤلي فوري: اختيار ظاهر وقفل الأزرار و«وصل تصويتك» قبل أي شبكة
    if (btn) btn.classList.add('sel');
    document.querySelectorAll('.vote-btn, .photo-card').forEach(b => { if (b.tagName === 'BUTTON') b.disabled = true; });
    const done = document.querySelector('[data-vote-done]'); if (done) done.hidden = false;
    if (!S.game.submitted.includes(me.id)) S.game.submitted.push(me.id);
    updateLightDom();
    sendActReliable('vote', { value: v }, 'vote:' + answerContext()).then(ok => {
      if (!ok) { toast('تعذر إرسال تصويتك — تحقق من الاتصال وحاول مجددًا');
        if (S.game) S.game.submitted = S.game.submitted.filter(id => id !== me.id); // تراجع متفائل كامل
        const d2 = document.querySelector('[data-vote-done]'); if (d2) d2.hidden = true;
        document.querySelectorAll('.vote-btn, .photo-card').forEach(b => { if (b.tagName === 'BUTTON') b.disabled = false; }); }
    });
  },
  rescue(v, btn) {
    if (btn) btn.classList.add('sel');
    document.querySelectorAll('.vote-btn').forEach(b => b.disabled = true);
    sendActReliable('rescue', { value: v }, 'rescue:' + answerContext());
  },
  outVoteNow() { if (amAnyHost()) this.modSend('out-vote'); },
  submitGuess() { this.submitAnswerBar('guess-in'); },
  toggleGuesses() { ui.showAllGuesses = !ui.showAllGuesses; render(); },
  toggleDrawInfo() { ui.drawInfoOpen = !ui.drawInfoOpen; render(); },
  sendClue() { this.submitAnswerBar('clue-in'); },
  photoUpload(input) {
    const file = input.files && input.files[0]; if (!file) return;
    const inst = S && S.game && S.game.instanceId;
    const img = new Image();
    img.onerror = () => toast('تعذر قراءة الصورة — جرّب صورة ثانية 📸');
    img.onload = () => {
      if (!S.game || S.game.sub !== 'play' || (inst && S.game.instanceId !== inst)) { toast('انتهى وقت التصوير لهذه الجولة'); return; }
      const scale = Math.min(1, 420 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const dataUrl = cv.toDataURL('image/jpeg', .55);
      if (!S.game.submitted.includes(me.id)) S.game.submitted.push(me.id);
      updateLightDom();
      sendActReliable('answer', { value: dataUrl }, 'photo:' + answerContext()).then(ok => {
        if (!ok) { if (S.game) S.game.submitted = S.game.submitted.filter(id => id !== me.id);
          toast('تعذر إرسال الصورة — تحقق من الاتصال وحاول مجددًا'); render(); }
      });
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  },
  drawColor(c) { drawState.color = c;
    document.querySelectorAll('[data-draw-color]').forEach(b => b.classList.toggle('sel', b.dataset.drawColor === c)); },
  drawSize() { drawState.size = drawState.size >= 12 ? 3 : drawState.size + 3;
    const el = document.querySelector('[data-draw-size]'); if (el) el.textContent = drawState.size; },
  drawUndo() { const st = drawState.strokes.pop(); drawState.version++; render();
    sendAct('draw-op', { key: drawState.key, op: 'undo', strokeId: st ? st.id : null });
    const cv = document.getElementById('draw-canvas'); if (cv) sendDrawImg(cv, true); },
  drawClear() { drawState.strokes = []; drawState.version++; render();
    sendAct('draw-op', { key: drawState.key, op: 'clear' });
    const cv = document.getElementById('draw-canvas'); if (cv) sendDrawImg(cv, true); },
  // «اسم حيوان جماد»
  setLettersDur(v) {
    if (!isHost || !S) return;
    const cfg = lettersCfg();
    if (v === 'stop') cfg.stop = true;
    else { cfg.stop = false; cfg.dur = [45,60,90].includes(Number(v)) ? Number(v) : 60; }
    pushState(); if (ui.briefFor === 'letters') renderSheet();
  },
  toggleLettersCat(i) {
    if (!isHost || !S) return;
    const cfg = lettersCfg();
    const allCats = [...LETTER_CATS_DEFAULT, ...LETTER_CATS_OPTIONAL, ...cfg.cats.filter(c => !LETTER_CATS_DEFAULT.includes(c) && !LETTER_CATS_OPTIONAL.includes(c))];
    const cat = allCats[i]; if (!cat) return;
    if (cfg.cats.includes(cat)) {
      if (cfg.cats.length <= 2) return toast('لازم فئتين على الأقل');
      cfg.cats = cfg.cats.filter(c => c !== cat);
    } else { if (cfg.cats.length >= 8) return toast('الحد الأقصى ٨ فئات'); cfg.cats = [...cfg.cats, cat]; }
    pushState(); if (ui.briefFor === 'letters') renderSheet();
  },
  lettersCatDraft(v) { ui.lettersCatDraft = v; },
  addLettersCat(where) {
    if (!isHost || !S) return;
    const el = document.getElementById('letters-cat-in-' + where);
    const cat = String((el && el.value) || ui.lettersCatDraft || '').trim().slice(0, 20);
    if (!cat) return toast('اكتب اسم الفئة أولًا');
    const cfg = lettersCfg();
    if (cfg.cats.some(c => norm(c) === norm(cat))) return toast('هذه الفئة موجودة أصلًا');
    if (cfg.cats.length >= 8) return toast('الحد الأقصى ٨ فئات');
    cfg.cats = [...cfg.cats, cat];
    ui.lettersCatDraft = '';
    pushState(); if (ui.briefFor === 'letters') renderSheet();
    toast(`أُضيفت فئة «${cat}» ✅`);
  },
  toggleLettersHard(v) {
    if (!isHost || !S) return;
    lettersCfg().excludeHard = !!v;
    pushState(); if (ui.briefFor === 'letters') renderSheet();
  },
  letterInput(i, v) {
    if (lettersLocal.isLocked) return;
    syncLettersContext();
    lettersLocal.values[i] = v; // حالة محلية فقط: صفر إعادة رسم أثناء الكتابة
    const g = S && S.game;
    syncLettersSoloDom();
    // حفظ تلقائي صامت عند المضيف (debounce) — الـflush الأخير ليس النسخة الوحيدة
    clearTimeout(lettersLocal._draftTimer);
    lettersLocal._draftTimer = setTimeout(() => {
      const gg = S && S.game; if (!gg || gg.mech !== 'letters' || gg.sub !== 'play') return;
      sendAct('letters-submit', { answers: gg.cats.map((_, j) => String(lettersLocal.values[j] || '').trim()),
        draft: true, roundId: gg.roundId || '' });
    }, 900);
  },
  lettersHelp(i, btn) {
    const g = S && S.game;
    if (isSpectator() || ui.tv || !g || g.mech !== 'letters' || g.sub !== 'play' || lettersLocal.isLocked) return;
    if (g.participants && !g.participants.includes(me.id)) return;
    if (myLettersHelp(g)[i] || ((g.helpUsed && g.helpUsed[me.id]) || []).includes(i)) return;
    if (btn) { btn.disabled = true; btn.dataset.helpPending = '1'; }
    sendActReliable('letters-help', { catIdx: i, roundId: g.roundId || '' },
      'letters-help:' + lettersContext() + ':' + i).then(ok => {
        // المضيف يرد بالمثال خاصًا؛ إن تعذر الإرسال يرجع الزر، وإن وصل بلا مثال
        // (لا مثال/فئة مخصصة) تأتي رسالة المضيف ويُفك القفل بعد مهلة قصيرة.
        setTimeout(() => {
          const gg = S && S.game;
          if (gg && gg.mech === 'letters' && !myLettersHelp(gg)[i] &&
              !((gg.helpUsed && gg.helpUsed[me.id]) || []).includes(i)) {
            document.querySelectorAll('[data-help-btn="' + i + '"]').forEach(b => { b.disabled = false; delete b.dataset.helpPending; });
            if (!ok) toast('تعذر طلب المساعدة — تحقق من الاتصال واضغط مجددًا');
          }
          syncLettersHelpDom();
        }, ok ? 1200 : 0);
      });
  },
  letterFocus(i) {
    if (lettersLocal.activeIdx === i) { syncLettersSoloDom(); return; }
    lettersLocal.activeIdx = i;
    syncLettersSoloDom();
  },
  lettersGo(i, focus = true) {
    const g = S && S.game;
    if (!g || g.mech !== 'letters' || g.sub !== 'play' || lettersLocal.isLocked) return;
    const idx = Math.max(0, Math.min(g.cats.length - 1, Number(i) || 0));
    // احفظ المكتوب بالحقل الحالي قبل التنقل (القيمة أصلًا في lettersLocal.values)
    const cur = document.getElementById('letter-in-' + lettersLocal.activeIdx);
    if (cur) lettersLocal.values[lettersLocal.activeIdx] = cur.value;
    lettersLocal.activeIdx = idx;
    syncLettersSoloDom();
    if (focus) {
      const el = document.getElementById('letter-in-' + idx);
      if (el && document.activeElement !== el) el.focus({ preventScroll: true });
      try { if (el) el.setSelectionRange(el.value.length, el.value.length); } catch (e) {}
    }
  },
  lettersNav(dir) { this.lettersGo(lettersLocal.activeIdx + (dir > 0 ? 1 : -1)); },
  // ضغط زر التنقل لا يسرق التركيز فلا ينقفل كيبورد الآيفون؛ الحارس يمنع تكرار click بعده
  lettersNavBtn(event, i) {
    if (event) event.preventDefault();
    const now = Date.now();
    if (now - (lettersLocal.navGuardAt || 0) < 250) return;
    lettersLocal.navGuardAt = now;
    this.lettersGo(i);
  },
  lettersGoClick(i) { if (Date.now() - (lettersLocal.navGuardAt || 0) < 400) return; this.lettersGo(i); },
  lettersNavClick(dir) { if (Date.now() - (lettersLocal.navGuardAt || 0) < 400) return; this.lettersNav(dir); },
  letterKey(event, i) {
    if (!event || event.key !== 'Enter') return;
    event.preventDefault();
    const g = S && S.game; if (!g) return;
    if (i < g.cats.length - 1) this.lettersGo(i + 1);
    else if (g.cfg && g.cfg.stop && !lettersStopState(g).ready) {
      const st = lettersStopState(g);
      const idx = g.cats.findIndex((_, j) => !String(lettersLocal.values[j] || '').trim() || !lettersPrelim(lettersLocal.values[j], g.letter));
      toast(st.reason);
      if (idx >= 0) this.lettersGo(idx);
    } else this.submitLetters(document.getElementById('letters-stop-btn'));
  },
  submitLetters(btn) {
    if (isSpectator() || ui.tv || !S || !S.game || S.game.mech !== 'letters' || S.game.sub !== 'play' || lettersLocal.isLocked) return;
    const g = S.game;
    syncLettersContext();
    const answers = g.cats.map((_, i) => {
      const el = document.getElementById('letter-in-' + i);
      return String((el && el.value) || lettersLocal.values[i] || '').trim();
    });
    const emptyIdx = answers.findIndex(t => !t);
    if (g.cfg && g.cfg.stop && emptyIdx >= 0) {
      toast(`عبّئ كل الفئات أولًا — باقي «${g.cats[emptyIdx]}»`);
      this.lettersGo(emptyIdx);
      return;
    }
    if (g.cfg && g.cfg.stop) {
      const badIdx = answers.findIndex(t => !lettersPrelim(t, g.letter));
      if (badIdx >= 0) {
        toast(lettersNonsense(answers[badIdx])
          ? `«${answers[badIdx]}» تكرار عبثي — اكتب كلمة حقيقية في «${g.cats[badIdx]}» ثم ستوب`
          : `«${answers[badIdx]}» ما تبدأ بحرف ${g.letter} أو قصيرة — صحّح «${g.cats[badIdx]}» ثم ستوب`);
        this.lettersGo(badIdx);
        return;
      }
    }
    // ستوب: قفل فوري عند الضاغط نفسه (تعطيل+blur+شارة) قبل أي شبكة
    if (g.cfg && g.cfg.stop)
      applyLettersStop({ stoppedBy: me.id, stoppedAt: Date.now(), roundId: g.roundId || '',
        name: me.name, emoji: me.emoji }, { skipFlush: true });
    // إرسال متفائل فوري: حالة محلية وعدّاد قبل أي شبكة
    lettersLocal.sentCtx = lettersLocal.ctx;
    const sent = document.querySelector('[data-letters-sent]');
    if (sent) sent.hidden = false;
    if (btn) btn.textContent = g.cfg && g.cfg.stop ? '🛑 ستوب! تم التسليم ✅' : '✅ تم التسليم — تحديث إجاباتي';
    if (!g.submitted.includes(me.id)) g.submitted.push(me.id);
    updateLightDom();
    const dedupe = 'letters:' + lettersLocal.ctx + ':' + answers.join('|') + ':' + (g.cfg && g.cfg.stop ? 'stop' : 'done');
    sendActReliable('letters-submit', { answers, stop: !!(g.cfg && g.cfg.stop), roundId: g.roundId || '' }, dedupe).then(ok => {
      if (ok) return;
      // فشل نهائي: فك القفل حتى يقدر يعيد المحاولة بدل ما يعلق خارج الجولة
      lettersLocal.isLocked = false; lettersLocal.lockedRoundId = ''; lettersLocal.stopBanner = null;
      lettersLocal.flushedRoundId = '';
      if (S.game) S.game.submitted = S.game.submitted.filter(id => id !== me.id);
      render();
      const s2 = document.querySelector('[data-letters-sent]');
      if (s2) { s2.hidden = false; s2.textContent = 'تعذر الإرسال — إجاباتك محفوظة في الحقول، تحقق من الاتصال واضغط مجددًا'; }
      toast('تعذر إرسال ستوب — تحقق من الاتصال واضغط مجددًا');
    });
  },
  setLetterTrap(patch) {
    if (!amAnyHost() || !S || S.phase !== 'lobby') return;
    this.modSend('set-lettertrap', patch || {});
    if (ui.briefFor === 'lettertrap') setTimeout(() => renderSheet(), isHost ? 0 : 350);
  },
  setSpotLie(patch) {
    if (!amAnyHost() || !S || S.phase !== 'lobby') return;
    this.modSend('set-spotlie', patch || {});
    if (ui.briefFor === 'spotlie') setTimeout(() => renderSheet(), isHost ? 0 : 350);
  },
  setHotPotato(patch) {
    if (!amAnyHost() || !S || S.phase !== 'lobby') return;
    this.modSend('set-hotpotato', patch || {});
    if (ui.briefFor === 'hotpotato') setTimeout(() => renderSheet(), isHost ? 0 : 350);
  },
  setPhotoGuess(patch) {
    if (!amAnyHost() || !S || S.phase !== 'lobby') return;
    this.modSend('set-photoguess', patch || {});
    if (ui.briefFor === 'photoguess') setTimeout(() => renderSheet(), isHost ? 0 : 350);
  },
  setHiveMind(patch) {
    if (!amAnyHost() || !S || S.phase !== 'lobby') return;
    this.modSend('set-hivemind', patch || {});
    if (ui.briefFor === 'hivemind') setTimeout(() => renderSheet(), isHost ? 0 : 350);
  },
  hotDecision(decision) {
    const g = S && S.game;
    if (!amAnyHost() || isSpectator() || ui.tv || !g || g.mech !== 'hotpotato' || !g.hot) return;
    this.modSend('hot-decision', { decision,
      turnId: decision === 'cancel-boom' ? (g.hot.lastBoomTurnId || '') : (g.hot.turnId || ''),
      roundId: g.roundId || g.instanceId || '' });
  },
  hiveMergePick(id) {
    const g = S && S.game;
    if (!amAnyHost() || isSpectator() || ui.tv || !g || g.mech !== 'hivemind' || g.sub !== 'reveal') return;
    if (!id) { ui.hiveMergeSel = ''; render(); return; }
    if (!ui.hiveMergeSel) { ui.hiveMergeSel = id; render(); return; }
    if (ui.hiveMergeSel === id) { ui.hiveMergeSel = ''; render(); return; }
    const a = ui.hiveMergeSel; ui.hiveMergeSel = '';
    this.modSend('hive-merge', { a, b: id, roundId: g.roundId || g.instanceId || '' });
  },
  trapDecision(pid, decision) {
    if (!amAnyHost() || isSpectator() || ui.tv || !S || !S.game || S.game.mech !== 'lettertrap') return;
    this.modSend('trap-decision', { pid, decision, roundId: S.game.roundId || S.game.instanceId || '' });
  },
  spotInput(i, v) {
    syncSpotContext();
    spotLocal.values[i] = v; // حالة محلية فقط: صفر إعادة رسم أثناء الكتابة
    clearTimeout(spotLocal._draftTimer);
    spotLocal._draftTimer = setTimeout(() => {
      const g = S && S.game;
      if (!g || g.mech !== 'spotlie' || g.sub !== 'write' || spotLocal.lieIndex == null) return;
      const sentences = [0,1,2].map(j => {
        const el = document.getElementById('spot-in-' + j);
        return String((el && el.value) || spotLocal.values[j] || '').trim();
      });
      if (sentences.every(x => x))
        sendAct('spot-submit', { sentences, lieIndex: spotLocal.lieIndex, draft: true,
          roundId: g.roundId || g.instanceId || '' });
    }, 900);
  },
  spotKey(event, i) {
    if (!event || event.key !== 'Enter') return;
    event.preventDefault();
    if (i < 2) {
      const next = document.getElementById('spot-in-' + (i + 1));
      if (next) next.focus({ preventScroll: true });
    } else this.submitSpot(document.getElementById('spot-submit-btn'));
  },
  spotLiePick(i) {
    syncSpotContext();
    spotLocal.lieIndex = i;
    document.querySelectorAll('[data-spot-lie]').forEach(btn => {
      const selected = Number(btn.dataset.spotLie) === i;
      btn.classList.toggle('amber', selected);
      btn.classList.toggle('ghost', !selected);
      btn.textContent = selected ? '🤥 هذه هي الفبركة' : 'اجعلها الفبركة';
    });
    this.spotInput(i, spotLocal.values[i] || '');
  },
  submitSpot(btn) {
    if (isSpectator() || ui.tv || !S || !S.game || S.game.mech !== 'spotlie' || S.game.sub !== 'write') return;
    const g = S.game;
    if (g.participants && !g.participants.includes(me.id)) return toast('تتفرج هذه الجولة وتدخل من التالية 👀');
    syncSpotContext();
    const sentences = [0,1,2].map(i => {
      const el = document.getElementById('spot-in-' + i);
      return String((el && el.value) || spotLocal.values[i] || '').trim();
    });
    const emptyIdx = sentences.findIndex(x => trapNorm(x).replace(/ /g, '').length < 3);
    if (emptyIdx >= 0) {
      toast('اكتب الجمل الثلاث كاملة أولًا');
      const el = document.getElementById('spot-in-' + emptyIdx);
      if (el) el.focus({ preventScroll: true });
      return;
    }
    if (spotLocal.lieIndex == null) return toast('اختر أي جملة هي الفبركة 🤥');
    const wasMine = g.submitted.includes(me.id);
    spotLocal.sentCtx = spotLocal.ctx;
    const sent = document.querySelector('[data-spot-sent]');
    if (sent) sent.hidden = false;
    if (btn) btn.textContent = '✅ تم الإرسال سرًا — تحديث جُمَلي';
    if (!wasMine) g.submitted.push(me.id);
    updateLightDom();
    const dedupe = 'spot:' + spotLocal.ctx + ':' + sentences.join('|') + ':' + spotLocal.lieIndex;
    sendActReliable('spot-submit', { sentences, lieIndex: spotLocal.lieIndex,
      roundId: g.roundId || g.instanceId || '' }, dedupe).then(ok => {
      if (ok) return;
      if (S.game && !wasMine) S.game.submitted = S.game.submitted.filter(id => id !== me.id);
      spotLocal.sentCtx = '';
      render();
      const s2 = document.querySelector('[data-spot-sent]');
      if (s2) { s2.hidden = false; s2.textContent = 'تعذر الإرسال — جملك محفوظة في الحقول، تحقق من الاتصال واضغط مجددًا'; }
      toast('تعذر إرسال الجمل — تحقق من الاتصال واضغط مجددًا');
    });
  },
  spotVote(value, btn) {
    const g = S && S.game;
    if (isSpectator() || ui.tv || !g || g.mech !== 'spotlie' || g.sub !== 'vote' || !g.spot) return;
    if (g.spot.ownerId === me.id || g.submitted.includes(me.id)) return;
    if (g.participants && !g.participants.includes(me.id)) return;
    if (btn) btn.classList.add('sel');
    document.querySelectorAll('button.spot-option').forEach(b => { b.disabled = true; });
    if (!g.submitted.includes(me.id)) g.submitted.push(me.id);
    updateLightDom();
    sendActReliable('spot-vote', { value, turnId: g.spot.turnId },
      'spot-vote:' + g.spot.turnId).then(ok => {
        if (ok) return;
        if (S.game) S.game.submitted = S.game.submitted.filter(id => id !== me.id);
        toast('تعذر إرسال تصويتك — تحقق من الاتصال وحاول مجددًا');
        render();
      });
  },
  spotApprove() {
    const g = S && S.game;
    if (amAnyHost() && g && g.mech === 'spotlie' && g.spot)
      this.modSend('spot-approve', { turnId: g.spot.turnId || '' });
  },
  spotNext() {
    const g = S && S.game;
    if (amAnyHost() && g && g.mech === 'spotlie' && g.spot)
      this.modSend('spot-next', { turnId: g.spot.turnId || '' });
  },
  spotApproveNext() { this.spotApprove(); setTimeout(() => this.spotNext(), 450); },
  refetchWord() {
    const g = S && S.game;
    if (!isActorRound(g) || isSpectator() || ui.tv) return;
    if (isHost) { if (deliverRoundWord()) toast('أُعيد إرسال الكلمة لصاحب الدور 🔁'); return; }
    if (amAnyHost()) { this.modSend('resync'); toast('طلبنا إعادة إرسال الكلمة 🔁'); return; }
    if (g.actorId === me.id) { requestRoundWord(true); toast('طلبنا كلمتك من المضيف 🔁'); }
  },
  refetchCard() {
    const g = S && S.game;
    if (!g || g.mech !== 'out' || isSpectator() || ui.tv) return;
    if (isHost && H.secret && H.secret.priv) {
      Object.entries(H.secret.priv).forEach(([pid, kinds]) =>
        Object.entries(kinds).forEach(([k, v]) => sendPriv(pid, k, v)));
      toast('أُعيد إرسال البطاقات السرية 🔁'); return;
    }
    if (amAnyHost()) { this.modSend('resync'); toast('طلبنا إعادة إرسال البطاقات 🔁'); return; }
    requestCard(true); toast('طلبنا بطاقتك من المضيف 🔁');
  },
  hostCloseLetters() { if (amAnyHost()) sendAct('host-close-letters', {}); },
  hostEndRound() { if (amAnyHost() && confirm('إنهاء هذه الجولة الآن؟')) sendAct('host-end-round', {}); },
  voteLettersEntry(idx, accepted) {
    if (isSpectator() || ui.tv || !S || !S.game || S.game.mech !== 'letters' || S.game.sub !== 'reveal') return;
    const g = S.game, e = g.judge && g.judge.entries[idx];
    if (!e || !e.pending || e.pid === me.id) return;
    sendActReliable('letters-vote', { idx, accepted: !!accepted, roundId: g.roundId || '' },
      'letters-vote:' + lettersContext() + ':' + idx + ':' + !!accepted + ':' + Date.now());
  },
  toggleLettersEntry(idx, accepted) {
    if (!amAnyHost() || isSpectator() || ui.tv || !S || !S.game || S.game.mech !== 'letters' || S.game.sub !== 'reveal') return;
    const g = S.game, e = g.judge && g.judge.entries[idx];
    if (!e || !e.text || (!e.pending && e.accepted === !!accepted)) return;
    // لا حساب محلي متفائل: فعل المضيف نفسه يعيد حساب قيد الجولة في السجل ويبث المجاميع
    sendActReliable('letters-toggle', { idx, accepted: !!accepted, roundId: g.roundId || '' },
      'letters-toggle:' + lettersContext() + ':' + idx + ':' + !!accepted + ':' + Date.now());
  },
  next() {
    const g = S && S.game;
    if (g && g.mech === 'letters' && g.sub === 'reveal' && lettersPendingCount(g))
      return toast('فيه ' + lettersPendingCount(g) + ' إجابة بانتظار تصحيح المضيف ❓ حسمها أولًا');
    if (amAnyHost()) this.modSend('next');
  },
  backToLobby() { ui._navIntent = 'lobby'; if (isHost) goToLobby(); else if (amAnyHost()) this.modSend('go-lobby'); },
  goToLobby() { ui._navIntent = 'games'; if (isHost) goToLobby(); else if (amAnyHost()) this.modSend('go-lobby'); },
  resumeRound() { resumeRound(); },
  discardSnapshot() { discardSnapshot(); },
  openGallery() { ui.galleryOpen = true; ui.moreOpen = false; renderSheet(); },
  closeGallery() { ui.galleryOpen = false; renderSheet(); },
  bestDrawVote(entryId) { if (!isSpectator()) sendAct('bestdraw-vote', { entryId }); },
  bestDrawOpen() { if (amAnyHost()) this.modSend('bestdraw-open'); },
  bestDrawClose() { if (amAnyHost()) this.modSend('bestdraw-close'); },
  teamsToggle() { if (amAnyHost()) this.modSend('teams-toggle'); },
  teamsBalance() { if (amAnyHost()) this.modSend('teams-balance'); },
  teamSwitch(pid) { if (amAnyHost()) this.modSend('team-switch', { pid }); },
  shareGalleryWhats() {
    window.open('https://wa.me/?text=' + encodeURIComponent(galleryShareText()), '_blank', 'noopener');
  },
  shareGalleryImage() { shareGalleryImageFile(); },
  copyGallerySummary() { copyText(galleryShareText(), 'تم نسخ ملخص المعرض ✅'); },
  openReport() { ui.reportOpen = true; ui.moreOpen = false; renderSheet(); },
  closeReport() { ui.reportOpen = false; renderSheet(); },
  reportInput(v) { ui.reportText = String(v || '').slice(0, 600); },
  reportGameInput(v) { ui.reportGame = String(v || ''); },
  copyReport() {
    if (!String(ui.reportText || '').trim()) return toast('اكتب وصف المشكلة أولًا ✍️');
    copyText(reportText(), 'تم نسخ البلاغ — الصقه وأرسله ✅');
  },
  shareReportWhats() {
    if (!String(ui.reportText || '').trim()) return toast('اكتب وصف المشكلة أولًا ✍️');
    window.open('https://wa.me/?text=' + encodeURIComponent(reportText()), '_blank', 'noopener');
  },
  copySummary(title, lines) { copyText(whatsappSummary(title, lines), 'تم نسخ ملخص الواتساب ✅'); },
  copySummaryStored() { const sm = ui._summary || { title: 'ألعاب المجلس', lines: [] }; copyText(whatsappSummary(sm.title, sm.lines), 'تم نسخ ملخص الواتساب ✅'); },
  // سين جيم
  boardTeamCount(n) { ui.boardCfg.teamCount = n; render(); },
  boardTeamName(i, v) { ui.boardCfg.names[i] = v; updateBoardStart(); },
  boardSuggestNames() { ui.boardCfg.names = [...TEAM_SUGGEST]; render(); },
  boardPlayerNames() { S.players.slice(0, 6).forEach((p, i) => ui.boardCfg.names[i] = p.name);
    ui.boardCfg.teamCount = Math.min(6, Math.max(2, S.players.length)); render(); },
  catFilter(f) { ui.catFilter = f; render(); },
  catSearch(v) { ui.catSearch = v;
    clearTimeout(ui._catSearchT);
    ui._catSearchT = setTimeout(refreshCatGrid, 90); }, // بحث فوري بلا رسم لكل حرف
  toggleCat(id) { const cats = ui.boardCfg.cats, i = cats.indexOf(id);
    if (i >= 0) cats.splice(i, 1); else if (cats.length < 6) cats.push(id); else return toast('اخترت ٦ تصنيفات — ألغِ واحدًا أولًا');
    refreshCatGrid(); },
  boardValue(i, v) { ui.boardCfg.values[i] = Math.max(10, Number(v) || 100); render(); },
  boardTimer(n) { ui.boardCfg.timer = n; render(); },
  startBoard() { if (isHost) startBoard(); },
  openCell(cat, row) { sendAct('open-cell', { cat, row }); },
  boardAct(type) { sendAct(type, {}); },
  boardAdjust(team, delta) { sendAct('adjust', { team, delta }); },
  boardTool(type, team) { sendAct(type, { team }); },
  award(team) { sendAct('award', { team }); },
  boardAnswer() { this.submitAnswerBar('board-ans'); },
  toggleHistory() { ui.showHistory = !ui.showHistory; ui.moreOpen = false; if (S && S.phase === 'lobby' && ui.showHistory) ui.navTab = 'standings'; render(); if (S && S.phase === 'lobby') window.scrollTo({ top: 0, behavior: 'instant' }); },
  togglePlayed() { ui.showPlayed = !ui.showPlayed; ui.moreOpen = false; if (S && S.phase === 'lobby' && ui.showPlayed) ui.navTab = 'standings'; render(); if (S && S.phase === 'lobby') window.scrollTo({ top: 0, behavior: 'instant' }); },
  toggleScoreDetail() { ui.showScoreDetail = !ui.showScoreDetail; render(); },
  deletePlayedRound(id) {
    if (id === USED_IMPORT_ID) { try { localStorage.removeItem(USED_KEY); } catch (e) {} }
    savePlayedRounds(loadPlayedRounds().filter(r => r.id !== id));
    queueCloudDeleteRound(id);
    if (H && H.currentRound && H.currentRound.id === id) H.currentRound.deleted = true;
    syncExcluded();
    if (isHost && S) pushState(); else render();
    toast('حُذفت الجولة — أسئلتها صارت متاحة من جديد');
  },
  clearPlayedRounds() {
    if (!confirm('مسح سجل الجولات كاملًا؟ بترجع كل الأسئلة متاحة للتكرار من الصفر.')) return;
    try { localStorage.removeItem(USED_KEY); } catch (e) {}
    savePlayedRounds([]);
    queueCloudClearRounds();
    if (H && H.currentRound) H.currentRound.deleted = true;
    syncExcluded();
    if (isHost && S) pushState(); else render();
    toast('مُسح سجل الجولات — بداية من الصفر 🗂️');
  },
  buzz(btn) {
    if (isSpectator()) return;
    if (btn) { btn.disabled = true; btn.textContent = 'ضغطت! 🔔 بانتظار الحسم…'; }
    sendActReliable('buzz', { roundId: S && S.buzzer ? S.buzzer.roundId : null, clientTs: Date.now() + clockOffset },
      'buzz:' + (S && S.buzzer ? S.buzzer.roundId : ''));
  },
  toggleBuzzer() { toggleBuzzer(); },
  reopenBuzzer() { reopenBuzzer(); },
  toggleFamilyMode() {
    ui.familyMode = !ui.familyMode;
    localStorage.setItem('mg-family', ui.familyMode ? '1' : '0');
    if (ui.familyMode && ui.boardCfg)
      ui.boardCfg.cats = ui.boardCfg.cats.filter(id => KID_CATS.includes(id) || id.startsWith('custom-'));
    refreshCatGrid();
  },
  openCustom() { ui.customOpen = true; renderSheet(); },
  closeCustom() { ui.customOpen = false; renderSheet(); },
  saveCustom() {
    const title = (document.getElementById('custom-title').value || '').trim();
    if (!title) return toast('اكتب اسم التصنيف');
    const vals = [100,100,300,300,500,500], qs = [];
    for (let i = 0; i < 6; i++) {
      const q = document.getElementById('custom-q' + i).value.trim();
      const a = document.getElementById('custom-a' + i).value.trim();
      if (!q || !a) return toast('عبّئ الأسئلة الستة وأجوبتها كلها');
      qs.push({ q, a, value: vals[i] });
    }
    const packs = loadCustomPacks();
    const id = 'custom-' + uid();
    packs.push({ id, title, qs });
    saveCustomPacks(packs);
    queueCloudPack(id);
    ui.customOpen = false; renderSheet();
    if (ui.boardCfg && ui.boardCfg.cats.length < 6) ui.boardCfg.cats.push(id);
    render(); toast('حُفظت حزمتك الخاصة ✍️ وظهرت كتصنيف');
  },
  zoomImg(btn) { const img = document.getElementById('qimg'); if (!img) return;
    img.classList.toggle('zoom'); btn.textContent = img.classList.contains('zoom') ? '🔍 تصغير' : '🔍 تكبير'; },
};
if (location.hostname === 'localhost' || new URLSearchParams(location.search).has('debug')) window.__MG = { get S() { return S; }, get isHost() { return isHost; }, get role() { return myRole; }, get isSpectator() { return isSpectator(); }, get displayId() { return displayId; }, me, MG: window.MG, boardQid, gameQid, lettersJudgeWord, lettersPrelim, lettersNonsense, lettersDictSets,
  loadPlayedRounds, excludedQuestionIds, mergePlayedRounds, mergeCustomPacks, loadCloudPending,
  loadUsedQuestionIds, foldUsedQuestions, verifyCloudUser, syncCloud, flushCloudPending, handleAuthCallback, authSheetHtml, authErrorMsg, authPasswordErrorMsg, safeNextPath,
  get authUser() { return authUser; }, get cloudState() { return cloudState; },
  get connected() { return connected; }, get connShown() { return connShown; },
  get channelState() { return channel ? channel.state : null; }, cloudStatusText,
  render, renderSheet, syncWakeLock, cleanupRoomRuntime, AnswerInputBar, answerLocal, sendActReliable,
  drawState, drawRemote, applyDrawEvent, requestDrawSnapshot, paintDrawView, queueDrawFlush,
  lettersLocal, spotLocal, catAnswerOk, catBankItems, letterTrapCfg, spotLieCfg, hotPotatoCfg, hiveMindCfg, hiveKey, trapJudgeText, trapNorm, rebuildScoresFromLedger, ensureScoreLedger, ensureGameLedgers, computeScoreBreakdown, applyScores, recordTournamentGame, requestRoundWord, ensureRoundWord, applyWordPriv, myWordReady, hostWordPayload, deliverRoundWord,
  get priv() { return priv; }, playerInSite, presenceGroups, notePresence, featuredGame, absentSince, get shadowHost() { return shadowHost; }, coHostIds, hostIds, amAnyHost, promoteSelf, modAction, scheduleHostSync, get privPendingWord() { return privPendingWord; }, get wordReq() { return wordReq; }, lettersKey, lettersValid, lettersPrelim, lettersNonsense, lettersJudgeWord, normLetters, lettersCfg, recomputeLettersJudge, applyLettersStop, flushLettersSubmit, hostAction,
  get renderError() { return renderError; },
  get wakeLockHeld() { return !!wakeLock; },
  get wakeLockPending() { return wakeLockPending; },
  get timerCounts() { return { host: timers.host ? 1 : 0, timer: timers.timer ? 1 : 0,
    cloud: timers.cloud ? 1 : 0, joinWait: timers.joinWait ? 1 : 0,
    reconnect: reconnectTimer ? 1 : 0, connGrace: connGraceTimer ? 1 : 0,
    cloudFlush: cloudFlushTimer ? 1 : 0, cloudRetry: cloudRetryTimer ? 1 : 0,
    confetti: confettiRaf ? 1 : 0, channel: channel ? 1 : 0, authSub: authSub ? 1 : 0 }; } };
window.addEventListener('pagehide', () => { if (isHost && S) saveHostBackup(true); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && isHost && S) saveHostBackup(true); });
foldUsedQuestions();
initAuth();
render();
(function autoRejoin() {
  const urlCode = new URLSearchParams(location.search).get('room');
  if (displayRequested && urlCode) { ui.code = urlCode.toUpperCase(); joinDisplay(urlCode); return; }
  let dispRoom = null; dispRoom = ssGet('mg-display-room');
  if (dispRoom && !urlCode) { ui.code = dispRoom; joinDisplay(dispRoom); return; }
  const sv = savedRoom();
  if (sv && !sv.host && urlCode && sv.code === urlCode.toUpperCase() && me.name.trim()) {
    ui.code = sv.code; joinRoom();
  }
})();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // جوال فتح النسخة قبل النشر كان يبقى على كود قديم ما دام التطبيق مفتوحًا/مستأنفًا:
  // نفحص التحديث عند كل عودة للواجهة، وعند تفعيل نسخة جديدة نعيد التحميل مرة
  // واحدة في وقت آمن (رئيسية/لوبي) حتى لا تنقطع جولة جارية ولا تضيع الغرفة.
  let swReloaded = false, swUpdatePending = false, swInteracted = false;
  // أول ضغطة (إنشاء/لعب ضد الكمبيوتر) كانت تدخل اللوبي ثم يعيد تحديث SW
  // التحميل فيرجع للرئيسية وكود الانضمام ممتلئ من الرابط، فيبدو أنها لم تدخل.
  // بعد أي تفاعل لا إعادة تحميل أبدًا؛ النسخة الجديدة تعمل من الفتح الطبيعي التالي.
  ['pointerdown','keydown','touchstart'].forEach(ev =>
    document.addEventListener(ev, () => { swInteracted = true; }, { once: true, passive: true, capture: true }));
  const hadController = !!navigator.serviceWorker.controller; // أول تثبيت ليس تحديثًا
  const safeToReload = () => !swInteracted && !S && ui.screen === 'home' && !ui.waiting;
  const maybeReloadForUpdate = () => {
    if (!swUpdatePending || swReloaded || !safeToReload()) return;
    swReloaded = true; location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // أول فتح: لا إعادة تحميل زائدة تضيّع الاسم المكتوب
    swUpdatePending = true; maybeReloadForUpdate();
    if (!safeToReload() && S && S.phase !== 'lobby') toast('وصل تحديث جديد — بيُفعّل عند الفتح التالي 🔄');
  });
  setInterval(maybeReloadForUpdate, 4000);
  navigator.serviceWorker.register('/sw.js').then(reg => {
    const check = () => { try { reg.update(); } catch (e) {} };
    check();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    setInterval(check, 30 * 60 * 1000);
  }).catch(() => {});
}
})();
