import { decide, defaultPublicReplies, validateRule } from './rules.js';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
function node(tag, cls = '', text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
const paths = {
  reply:'M10 5 3 12l7 7v-4c5 0 8 1 11 5 0-8-4-11-11-11Z',
  layers:'M12 3 2 8l10 5 10-5L12 3ZM2 12l10 5 10-5M2 16l10 5 10-5',
  clock:'M3 11a9 9 0 1 1 2 7M3 4v7h6M12 7v5l3 2',
  settings:'M10 2h4l.7 2.4 2 .9 2.3-1.1 2.6 4-1.9 1.9v3.8l1.9 1.9-2.6 4-2.3-1.1-2 .9L14 22h-4l-.7-2.4-2-.9L5 19.8l-2.6-4 1.9-1.9v-3.8L2.4 8.2l2.6-4 2.3 1.1 2-.9L10 2ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  ig:'M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm1.2-5.3h.2',
  down:'m6 9 6 6 6-6', plus:'M12 4v16M4 12h16', check:'m4 12 5 5L20 6',
  right:'m9 5 7 7-7 7',left:'m15 4-8 8 8 8',x:'M5 5l14 14M5 19 19 5',
  image:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM3 17l5-5 3 3 4-5 6 7M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  reel:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM4 9h16M8 3l3 6M14 3l3 6m-7 3v6l5-3Z',
  chat:'M20 11.5a8.5 8.5 0 0 1-12 8L3 21l1.5-5A8.5 8.5 0 1 1 20 11.5Z',
  person:'M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm3 4 2.5 2.5L22 9',
  send:'m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2',trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  eye:'M2 12C7 2 17 2 22 12 17 22 7 22 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  reset:'M4 4v7h7M4 11a8.5 8.5 0 1 1 2 7',
  phone:'M4 3h4l2 5-3 3q2 4 6 6l3-3 5 2v4c0 3-9 1-14-4S1 3 4 3Z',
  video:'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm12 5 6-4v12l-6-4',
  camera:'M4 6h4l2-3h4l2 3h4q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  mic:'M9 6a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0ZM5 11a7 7 0 1 0 14 0M12 18v4',
  plusCircle:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v10M7 12h10',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6M12 7v.2',
  external:'M14 3h7v7M21 3 10 14M10 5H4v15h15v-6'
};
function icon(element, name) {
  element.setAttribute('aria-hidden','true');
  element.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>';
  return element;
}
all('[data-icon]').forEach(i => icon(i, i.dataset.icon));

let state = { rules: [], tunnel:{} }, current, dirty = false, mode = 'new', toastTimer;
const sample = {
  title: '제주 여행 지도 공유', type: 'reel', media: '', keywords: [], word: '확인', sample: true,
  prompt: '안녕하세요! 제주 여행 지도를 받으시려면 먼저 계정을 팔로우해 주세요 😊',
  final: '팔로우 감사합니다! 🍊\n요청하신 제주 여행 지도 보내드려요.\nhttps://example.com/jeju'
};
const blank = { title: '', type: 'post', media: '', keywords: [], word: '확인',
  prompt: '안녕하세요! 계정을 팔로우한 뒤 답장해 주세요 😊', final: '' };
const typeName = r => r.type === 'reel' ? '릴스' : '게시글';
const dateTime = t => new Date(t).toLocaleString('ko-KR', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });

function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, error ? 5500 : 3000);
}
function health(up) {
  $('health').classList.toggle('good', up);
  $('health').textContent = up ? '로컬 서버 실행 중' : '서버 연결 끊김';
}
async function api(path, body = {}, signal) {
  let res;
  try {
    res = await fetch('/api/' + path, { method: 'POST', headers: { 'X-DM-Local':'1', 'Content-Type':'application/json' }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    health(false);
    throw Error('로컬 서버와 연결할 수 없습니다. 서버를 다시 실행하세요.');
  }
  health(true);
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '요청을 처리하지 못했습니다.');
  return data;
}
function handle(fn) {
  return async event => {
    const button = event?.currentTarget;
    if (button) button.disabled = true;
    try { await fn(event); } catch (err) { toast(err.message, true); }
    finally { if (button) button.disabled = false; }
  };
}
$('login').onchange = () => {
  $('manualToken').open = $('login').value === 'instagram';
  $('oauthControls').hidden = $('login').value !== 'unified';
  $('unifiedHelp').hidden = $('login').value !== 'unified';
  $('instagramHelp').hidden = $('login').value !== 'instagram';
};
function renderState(next) {
  const lastUrl = state.tunnel.url || state.tunnel.fixedUrl;
  state = next;
  const tunnel = state.tunnel;
  $('toggleTunnel').textContent = tunnel.running ? 'ngrok 중지' : 'ngrok 시작';
  $('tunnelStatus').textContent = tunnel.error || (tunnel.running ? (tunnel.url ? 'ngrok 연결됨' : 'ngrok 연결 중…') : '');
  const address = tunnel.url || tunnel.fixedUrl || '';
  $('publicUrl').readOnly = tunnel.running;
  if (lastUrl !== address && (address || $('publicUrl').value === lastUrl)) {
    $('publicUrl').value = address;
    $('publicUrl').oninput();
  }
  $('total').textContent = state.rules.length;
  $('accountBtn').textContent = state.username ? '@' + state.username : 'Instagram 연결';
  $('chatName').textContent = state.username || 'my_instagram';
  $('pending').textContent = '답장 대기 ' + state.waiting + '건 · 처리 중 ' + state.queued + '건';
  $('identity').textContent = state.account ? '@' + state.username + ' 연결됨 · ' + dateTime(state.connectedAt) : '';
  $('connect').textContent = state.account ? '연결 정보 갱신' : '계정 확인 후 저장';
  if (state.secretSaved) $('secret').placeholder = '저장됨 · 비워 두면 기존 값 유지';
  if (state.account) {
    const firstConnection = !$('login').disabled;
    $('login').value = state.login;
    $('login').disabled = true;
    if (firstConnection) $('login').onchange();
    $('username').placeholder = '@' + state.username;
    $('token').placeholder = '비워 두면 기존 값 유지';
  }
  $('ngrokControls').hidden = state.customOrigin;
  $('customInfo').hidden = !state.customOrigin;
  if (state.customOrigin) {
    $('publicUrl').value = state.publicUrl;
    $('publicUrl').oninput();
  }
  $('noticeLinks').hidden = !state.publicUrl || !state.noticesPublished;
  if (state.publicUrl && state.noticesPublished) {
    $('privacyLink').href = state.publicUrl + '/privacy';
    $('deletionLink').href = state.publicUrl + '/data-deletion';
  }
  for (const key of ['appId','configId']) {
    if (!$(key).value && state.oauth[key]) $(key).value = state.oauth[key];
  }
  $('metaLogin').textContent = state.oauth.pending ? '로그인 다시 시작' : state.account ? 'Meta로 다시 연결' : 'Meta로 로그인';
  $('oauthStatus').textContent = state.oauth.message || (state.publicUrl ? '' : '첫 단계에서 공개 주소를 먼저 연결하세요.');
  $('subStatus').textContent = state.subscribed ? '계정 구독 완료' : '아직 구독하지 않았습니다.';
  $('verifyStatus').textContent = state.verifiedAt ? '마지막 콜백 인증 ' + dateTime(state.verifiedAt) : '콜백 인증 요청을 기다리고 있습니다.';
  $('tunnel').textContent = 'ngrok http --inspect=false http://127.0.0.1:' + state.hookPort +
    (tunnel.fixedUrl ? ' --url ' + tunnel.fixedUrl : '');
  $('webhookStatus').textContent = (state.lastEvent ? '마지막 서명 확인 (Meta 샘플 포함) ' + dateTime(state.lastEvent) : '서버 시작 후 수신한 알림이 없습니다.') +
    (state.lastFailure && (!state.lastEvent || state.lastEvent < state.lastFailure) ? ' 최근 요청의 서명이 맞지 않습니다. 앱 시크릿을 확인하세요.' : '');
  const received = at => at ? dateTime(at) : '수신 대기 중';
  $('inboundStatus').textContent = '댓글 ' + received(state.lastComment) + '  ·  DM ' + received(state.lastReply);
}
async function refresh() { renderState(await api('status')); }
function readRule() {
  return {
    ...current, title: $('name').value.trim(), enabled: $('enabled').checked,
    publicReplyEnabled: $('publicReplyEnabled').checked,
    publicReplies: [...new Set($('publicReplies').value.split('\n').map(line => line.trim()).filter(Boolean))],
    keywords: $('keywordBlock').hidden ? [] : $('keywords').value.split(',').map(k => k.trim()).filter(Boolean),
    prompt: $('prompt').value.trim(), word: $('word').value.trim(), final: $('final').value.trim()
  };
}
// Only keep signed thumbnail URLs in this tab for a few minutes. Saved rules contain IDs.
const pictures = new Map();
function rememberPicture(media, url) {
  if (pictures.size >= 300) pictures.delete(pictures.keys().next().value);
  pictures.set(media, { url, expires:Date.now() + 5 * 60_000 });
}
function picture(m, lazy = false) {
  const box = node('span','mediaThumb');
  box.setAttribute('aria-hidden','true');
  box.append(icon(node('i'), m.type === 'reel' ? 'reel' : 'image'));
  const show = url => {
    if (!url) { box.classList.remove('loading'); return; }
    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    if (lazy) img.loading = 'lazy';
    box.classList.add('loading');
    img.onload = () => {
      box.classList.replace('loading','loaded');
    };
    img.onerror = () => {
      box.classList.remove('loading');
      img.remove();
      if (pictures.get(m.media)?.url === url) pictures.delete(m.media);
    };
    box.append(img);
    img.src = url;
  };
  const cached = pictures.get(m.media);
  if (m.thumbnail !== undefined) {
    rememberPicture(m.media, m.thumbnail);
    show(m.thumbnail);
  } else if (cached?.expires > Date.now()) {
    show(cached.url);
  } else if (m.id && m.media && state.rules.some(r => r.id === m.id && r.media === m.media)) {
    box.classList.add('loading');
    api('media/cover', {id:m.id,media:m.media}).then(({thumbnail}) => {
      rememberPicture(m.media, thumbnail);
      if (box.isConnected) show(thumbnail);
    }).catch(() => show(''));
  }
  return box;
}
function showMedia() {
  $('cover').querySelector('.mediaThumb')?.remove();
  if (current.media) $('cover').append(picture(current));
  $('cover').classList.toggle('example', !!current.sample);
  icon($('cover').querySelector('i'),current.type === 'reel' ? 'reel' : 'image');
  $('mediaName').textContent = current.sample ? '제주 2박 3일 여행 코스 🍊' :
    current.media ? current.caption || current.title || typeName(current) + ' ' + current.media : '게시물을 선택하세요';
  $('mediaLabel').textContent = current.sample ? '릴스 · 예시 콘텐츠' :
    current.media ? typeName(current) + ' · ' + current.media : 'Instagram에서 불러오기 또는 미디어 ID 입력';
  $('pickLabel').textContent = current.media || current.sample ? '변경' : '선택';
  $('draft').textContent = current.sample ? '예시' : current.enabled ? '발송 중' : current.id ? '꺼짐' : '신규';
  $('draft').classList.toggle('active',!!current.enabled);
}
let publicIndex = 0;
function loadRule(rule) {
  current = { ...rule };
  dirty = false;
  $('name').value = rule.title;
  $('enabled').checked = !!rule.enabled;
  $('publicReplyEnabled').checked = !!rule.publicReplyEnabled;
  $('publicReplies').value = (rule.publicReplies ?? defaultPublicReplies).join('\n');
  publicIndex = 0;
  $('keywords').value = rule.keywords.join(', ');
  $('keywordBlock').hidden = !rule.keywords.length;
  document.querySelector('[name=criteria][value=' + (rule.keywords.length ? 'keywords' : 'all') + ']').checked = true;
  for (const f of ['word','prompt','final']) $(f).value = rule[f];
  document.querySelector('.sheetBottom').hidden = !rule.id;
  showMedia();
  preview();
}
function publicPreview(r) {
  $('publicFields').hidden = !r.publicReplyEnabled;
  const lines = r.publicReplies;
  const invalid = lines.length > 10 || !lines.length || lines.some(line => line.length > 200);
  $('publicCount').textContent = lines.length + ' / 10개';
  $('publicCount').classList.toggle('danger',invalid);
  $('publicReplies').setAttribute('aria-invalid',String(r.publicReplyEnabled && invalid));
  $('nextPublic').hidden = lines.length < 2;
  $('publicPreview').textContent = lines.length ? lines[publicIndex % lines.length] : '문구를 한 개 이상 입력하세요.';
}
$('nextPublic').onclick = () => { publicIndex++; publicPreview(readRule()); };
$('publicReplies').oninput = () => { publicIndex = 0; };
function preview(replies = []) {
  const r = readRule();
  publicPreview(r);
  r.word ||= '확인';
  r.prompt ||= '팔로우 확인 메시지';
  r.final ||= '최종 DM을 입력하면 여기에 표시됩니다.';
  $('promptCount').textContent = $('prompt').value.length + ' / 900';
  $('finalCount').textContent = $('final').value.length + ' / 1000';
  const chat = $('conversation');
  const caption = r.keywords[0] || (current.sample ? '지도 부탁드려요!' : '댓글 남겼어요!');
  chat.replaceChildren(node('div','time', typeName(r) + '에 “' + caption + '” 댓글을 남겼습니다.'));
  function bubble(text, mine = false) {
    const row = node('div', mine ? 'message mine' : 'message');
    if (!mine) row.append(node('span','avatar'));
    row.append(node('span', 'bubble', text));
    chat.append(row);
  }
  let decision = decide(r, mode === 'yes' ? true : mode === 'no' ? false : null);
  bubble(decision.text);
  for (const follow of replies) {
    bubble(r.word, true);
    decision = decide(r, follow, { reply:true, reminded:decision.kind === 'reminder' });
    if (decision.text) bubble(decision.text);
  }
  if (decision.kind !== 'final') {
    const options = node('div','test');
    for (const follow of [true,false]) {
      if (!follow && replies.length) continue;
      const button = node('button','', follow ? '팔로우 후 답장' : '팔로우 없이 답장');
      button.onclick = () => preview([...replies,follow]);
      options.append(button);
    }
    chat.append(options);
    $('hint').textContent = replies.length ? '아직 팔로우하지 않아 안내를 한 번 더 보냈습니다. 팔로우 후 다시 답장해 보세요.' :
      '답장 버튼으로 테스트해 보세요. 실제 DM은 발송되지 않습니다.';
  } else {
    chat.append(node('div','time','팔로우 확인 완료 · 최종 DM 발송 예시'));
    $('hint').textContent = '팔로워로 확인되면 최종 DM을 보냅니다. 미리보기에서는 실제로 발송되지 않습니다.';
  }
  chat.scrollTop = replies.length ? chat.scrollHeight : 0;
}
function setMode(value) {
  mode = value;
  all('[data-mode]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.mode === mode)));
  preview();
}
all('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('reset').onclick = () => setMode('new');
document.querySelector('.sheet').oninput = () => {
  dirty = true;
  $('keywordBlock').hidden = document.querySelector('[name=criteria]:checked').value === 'all';
  preview();
};

function openDialog(title, picker = false) {
  $('dialog').classList.toggle('picker',picker);
  $('dialogTitle').textContent = title;
  const body = $('dialogBody');
  body.replaceChildren();
  $('dialog').showModal();
  $('dialog').scrollTop = 0;
  return body;
}
$('close').onclick = () => $('dialog').close();
function item(rule, label, action) {
  const button = node('button','item');
  const info = node('span','targetInfo');
  info.append(node('strong','',rule.title),node('small','',label));
  button.append(picture(rule, true),info,icon(node('i'),'right'));
  button.onclick = action;
  return button;
}
const canLeave = () => !dirty || confirm('저장하지 않은 변경사항을 버릴까요?');
$('new').onclick = () => {
  if (!canLeave()) return;
  loadRule(blank);
  $('name').focus();
};
$('library').onclick = handle(async () => {
  await refresh();
  const body = openDialog('내 자동화');
  if (!state.rules.length) body.append(node('p','empty','저장된 자동화가 없습니다. 예시를 수정하거나 새 자동화를 만들어 보세요.'));
  for (const r of state.rules) body.append(item(r, [typeName(r), r.media || '게시물 미선택',r.enabled ? '발송 중' : '꺼짐', r.publicReplyEnabled ? '공개 대댓글' : ''].filter(Boolean).join(' · '), () => {
    if (!canLeave()) return;
    $('dialog').close();
    loadRule(r);
  }));
  const add = node('button','primary','새 자동화 만들기');
  add.onclick = () => { $('dialog').close(); $('new').click(); };
  body.append(add);
});
function selectMedia(m) {
  const old = current;
  if (m.thumbnail !== undefined) rememberPicture(m.media,m.thumbnail);
  if (!$('name').value.trim() || old.sample || $('name').value === old.caption) $('name').value = m.title;
  current = { ...old, media:m.media, type:m.type, sample:false, caption:m.title };
  if (old.media !== m.media) {
    $('enabled').checked = false;
    if (old.media) $('publicReplyEnabled').checked = false;
  }
  if (old.sample && $('final').value === sample.final) $('final').value = '';
  if (old.sample && $('prompt').value === sample.prompt) $('prompt').value = blank.prompt;
  dirty = true;
  $('dialog').close();
  showMedia();
  preview();
  if (old.sample) toast('게시물을 선택했습니다. 발송할 메시지를 입력하세요.');
}
function mediaTile(m) {
  const tile = node('button','mediaTile');
  const frame = node('span','tileFrame');
  frame.append(picture(m,true));
  if (m.carousel || m.type === 'reel') {
    frame.append(icon(node('i','tileType'),m.carousel ? 'layers' : 'reel'));
  }
  const selected = m.media === current.media;
  if (selected) {
    tile.setAttribute('aria-current','true');
    frame.append(icon(node('i','tileCheck'),'check'));
  }
  const title = m.title === m.media ? typeName(m) + ' ' + m.media : m.title;
  tile.title = title;
  const label = m.carousel ? '여러 장' : typeName(m);
  tile.append(frame, node('strong','',title), node('small','',[label,m.date].filter(Boolean).join(' · ')));
  tile.onclick = () => selectMedia(m);
  return tile;
}

function mediaSkeleton() {
  const tile = node('div','mediaTile skeleton');
  tile.setAttribute('aria-hidden','true');
  tile.append(node('span','tileFrame loading'), node('strong','loading'), node('small','loading'));
  return tile;
}

function mediaPicker(body, manual) {
  const toolbar = node('div','mediaToolbar');
  const tabs = node('div','mediaFilters');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label','콘텐츠 필터');
  const toggle = node('button','quiet','ID 직접 입력');
  toggle.setAttribute('aria-controls','manualMedia');
  toolbar.append(tabs,toggle);
  const list = node('div','mediaList');
  const items = node('div','mediaGrid');
  const notice = node('p','mediaNotice');
  notice.setAttribute('role','status');
  const more = node('button','mediaMore','더 보기');
  list.append(items,notice,more);
  body.append(toolbar,manual,list);
  const cancel = new AbortController();
  $('dialog').addEventListener('close', () => cancel.abort(), {once:true});
  let filter = 'all', after, loading = false, error = '';
  const entries = new Map();
  function render() {
    let count = 0;
    for (const {m,tile} of entries.values()) {
      tile.hidden = filter !== 'all' && m.type !== filter;
      if (!tile.hidden) count++;
    }
    items.querySelectorAll('.skeleton').forEach(el=>el.remove());
    if (loading) {
      for (let i=0; i<(count ? 4 : 8); i++) items.append(mediaSkeleton());
    }
    items.setAttribute('aria-busy', String(loading));
    notice.classList.toggle('srOnly', loading || (count > 0 && !error));
    notice.textContent = loading ? 'Instagram에서 게시물을 불러오는 중입니다.' :
      error || (count ? count + '개 표시 중' : after ? '이 페이지에 해당하는 게시물이 없습니다. 더 보기를 눌러보세요.' : '선택할 게시물이 없습니다.');
    more.hidden = loading || (!after && !error);
    more.textContent = error ? '다시 시도' : '더 보기';
  }
  for (const [value,label] of [['all','전체'],['reel','릴스'],['post','게시글']]) {
    const tab = node('button','',label);
    tab.setAttribute('aria-pressed',String(value === filter));
    tab.onclick = () => {
      filter = value;
      for (const el of tabs.children) el.setAttribute('aria-pressed',String(el === tab));
      toggle.setAttribute('aria-expanded','false');
      manual.hidden = true;
      list.hidden = false;
      $('dialogBody').scrollTop = 0;
      render();
    };
    tabs.append(tab);
  }
  manual.hidden = true;
  toggle.setAttribute('aria-expanded','false');
  toggle.onclick = () => {
    manual.hidden = !manual.hidden;
    list.hidden = !manual.hidden;
    toggle.setAttribute('aria-expanded',String(!manual.hidden));
    if (!manual.hidden) manual.querySelector('input').focus();
  };
  async function load() {
    if (loading) return;
    loading = true;
    error = '';
    render();
    try {
      const result = await api('media', {after}, cancel.signal);
      if (cancel.signal.aborted) return;
      for (const m of result.items) {
        if (entries.has(m.media)) continue;
        const tile = mediaTile(m);
        entries.set(m.media,{m,tile});
        items.append(tile);
      }
      after = result.after;
    } catch (e) {
      error = e.message;
    } finally {
      loading = false;
      if (!cancel.signal.aborted) render();
    }
  }
  more.onclick = load;
  load();
}
$('target').onclick = () => {
  const body = openDialog('게시글 또는 릴스 선택',!!state.account);
  const manual = node('section','manualMedia');
  manual.id = 'manualMedia';
  if (!state.account) {
    body.append(node('p','','Instagram을 연결하면 내 게시글과 릴스를 목록에서 고를 수 있습니다.'));
    const link = node('a','btn','Instagram 연결 설정');
    link.href = '#settings';
    link.onclick = () => $('dialog').close();
    body.append(link);
  }
  const fields = node('div','fields');
  const kind = node('label','','콘텐츠 종류');
  const select = node('select');
  for (const type of ['post','reel']) select.add(new Option(typeName({type}),type));
  select.value = current.type;
  kind.append(select);
  const id = node('label','','미디어 ID 직접 입력');
  const input = node('input');
  input.placeholder = '숫자 ID';
  input.value = current.media;
  input.inputMode = 'numeric';
  id.append(input);
  fields.append(kind,id);
  const help = node('p','','공유 링크가 아닌 Instagram API의 숫자 ID를 입력하세요.');
  const ok = node('button','primary','이 게시물 선택');
  ok.onclick = () => {
    const media = input.value.trim();
    if (!/^\d{1,32}$/.test(media)) {
      help.textContent = '1~32자리 숫자만 입력하세요.';
      input.focus();
      return;
    }
    selectMedia({ media, type:select.value, title:typeName({type:select.value}) + ' ' + media });
  };
  manual.append(fields,help,ok);
  if (state.account) mediaPicker(body,manual);
  else body.append(manual);
};
$('save').onclick = handle(async () => {
  const rule = readRule();
  if (!$('keywordBlock').hidden && !rule.keywords.length) throw Error('댓글 키워드를 입력하세요.');
  validateRule(rule);
  if (rule.enabled) {
    if (!rule.media) throw Error('실제 발송을 시작하려면 게시물부터 선택하세요.');
    if (!state.subscribed) throw Error('연결 설정에서 계정 연결과 웹훅 구독을 마쳐 주세요.');
    const notice = rule.publicReplyEnabled ? ' 첫 DM을 보낸 뒤 공개 대댓글도 한 번 게시합니다.' : '';
    if (!confirm('이 게시물의 조건에 맞는 댓글에 실제 DM을 자동 발송합니다.' + notice + ' 메시지와 링크를 확인하셨나요?')) return;
  } else if (current.enabled && !confirm('자동 발송을 중지하면 대기 중인 답장도 취소됩니다. 저장할까요?')) return;
  const saved = await api('save',rule);
  loadRule(saved);
  await refresh();
  toast(saved.enabled ? '저장했습니다. 자동 발송이 켜졌습니다.' : '저장했습니다. 자동 발송은 꺼져 있습니다.');
});
$('remove').onclick = handle(async () => {
  if (!confirm('자동화와 대기 중인 발송을 삭제할까요?')) return;
  renderState(await api('remove',{id:current.id}));
  loadRule(state.rules[0] || blank);
  toast('자동화를 삭제했습니다.');
});

$('metaLogin').onclick = handle(async () => {
  if (!state.publicUrl) throw Error('고정 HTTPS 주소를 먼저 연결하세요.');
  const win = window.open('about:blank','_blank');
  if (!win) throw Error('이 관리 화면의 팝업을 허용하세요.');
  win.opener = null;
  try {
    const {url} = await api('oauth/start',{appId:$('appId').value.trim(),configId:$('configId').value.trim(),
      username:$('username').value.trim(),secret:$('secret').value.trim()});
    if (new URL(url).origin !== 'https://www.facebook.com') throw Error('Meta 로그인 주소를 확인하세요.');
    $('secret').value='';
    win.location.replace(url);
  } catch(e) {
    win.close();
    throw e;
  }
  await refresh();
});
window.addEventListener('focus', () => {
  if (state.oauth?.pending) refresh().catch(()=>{});
});
$('connect').onclick = handle(async () => {
  renderState(await api('connect',{login:$('login').value,username:$('username').value,token:$('token').value,secret:$('secret').value}));
  $('token').value = $('secret').value = '';
  toast('Instagram 계정 정보를 확인했습니다.');
});
$('subscribe').onclick = handle(async () => {
  if (!state.account) throw Error('Instagram을 먼저 연결하세요.');
  if (!confirm('Meta에서 이 계정의 댓글과 메시지 알림을 구독할까요?')) return;
  renderState(await api('subscribe'));
  toast('댓글과 메시지 알림을 구독했습니다.');
});
$('publicUrl').oninput = () => {
  $('redirectRow').hidden = $('callbackRow').hidden = true;
  try {
    const url = new URL($('publicUrl').value);
    if (url.protocol !== 'https:') return;
    $('callback').textContent = url.origin + '/webhook';
    $('redirect').textContent = url.origin + '/auth/callback';
    $('redirectRow').hidden = $('callbackRow').hidden = false;
  } catch { /* Wait for a complete URL. */ }
};
async function copy(value) {
  await navigator.clipboard.writeText(value);
  toast('클립보드에 복사했습니다.');
}
$('toggleTunnel').onclick = handle(async () => {
  const active = state.tunnel.running;
  if (!active && !$('publicUrl').value.trim()) throw Error('ngrok 고정 주소를 입력하세요.');
  if (!confirm(active ? 'ngrok을 중지하면 댓글 알림과 다음 서버 시작 시 자동 연결이 중단됩니다. 중지할까요?' :
    'ngrok으로 웹훅 포트만 공개하고 서버를 다시 시작할 때 자동 연결합니다. 시작할까요?')) return;
  const url = $('publicUrl').value.trim().replace(/\/$/, '');
  renderState(await api(active ? 'tunnel/stop' : 'tunnel/start', active ? {} : {url}));
});
setInterval(() => {
  if ((state.oauth?.pending || (state.tunnel.running && !state.tunnel.url)) && !document.hidden) refresh().catch(() => {});
}, 2000);
$('copyCmd').onclick = handle(() => copy($('tunnel').textContent));
$('copyRedirect').onclick = handle(() => copy($('redirect').textContent));
$('copyUrl').onclick = handle(() => copy($('callback').textContent));
$('copyToken').onclick = handle(async () => {
  const promise = api('verify-token').then(data => new Blob([data.token],{type:'text/plain'}));
  await navigator.clipboard.write([new ClipboardItem({'text/plain':promise})]);
  toast('인증 토큰을 복사했습니다. Meta에 붙여넣으세요.');
});
const actions = {final:'최종 DM',prompt:'팔로우 안내',reminder:'재안내',waiting:'답장 대기',error:'오류',uncertain:'확인 필요',unavailable:'조회 불가',
  public_sent:'대댓글 게시',public_error:'대댓글 실패',public_uncertain:'대댓글 확인 필요'};
async function history() {
  const records = await api('history');
  const container = $('records');
  container.replaceChildren();
  if (!records.length) container.append(node('p','empty','아직 발송 기록이 없습니다. 자동화를 켜면 여기에 처리 결과가 표시됩니다.'));
  for (const r of records) {
    const row = node('div','record');
    const name = node('div','',r.title);
    name.append(node('small','',r.detail));
    row.append(name,node('span',['error','uncertain','unavailable','public_error','public_uncertain'].includes(r.action)?'danger':'link',actions[r.action]),node('time','',dateTime(r.at)));
    container.append(row);
  }
}
$('refresh').onclick = handle(async () => { await refresh(); await history(); });
function navigate() {
  const pages = ['editor','log','settings'];
  const page = pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'editor';
  for (const p of pages) $(p).hidden = p !== page;
  all('nav a').forEach(a => {
    if (a.hash === '#' + page) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  if (page === 'log') $('refresh').click();
  if (page === 'settings') handle(refresh)();
  window.scrollTo(0,0);
}
window.addEventListener('hashchange',navigate);
window.addEventListener('beforeunload',event => { if (dirty) event.preventDefault(); });
try { await refresh(); } catch (e) { toast(e.message,true); }
loadRule(state.rules[0] || sample);
navigate();
setInterval(() => { if (!document.hidden) refresh().catch(() => {}); },15000);
