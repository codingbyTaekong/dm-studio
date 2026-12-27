export const day = 86_400_000;
export const numeric = value => typeof value === 'string' && /^\d{1,32}$/.test(value);
export const normalize = text => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
export const defaultPublicReplies = [
  '💌 DM으로 보내드렸어요!',
  '📩 메시지 요청함도 확인해 주세요!',
  '🤍 안내 메시지 보내드렸어요!'
];
export const deleteRequest = 'dm studio 데이터 삭제';

export class InputError extends Error {}
export function check(condition, message) {
  if (!condition) throw new InputError(message);
}

function field(value, name, max, optional = false) {
  check(typeof value === 'string' && (optional || value.trim()) && value.trim().length <= max,
    `${name} 항목을 ${max}자 이내로 입력하세요.`);
  return value.trim();
}

export function validateRule(data) {
  const media = field(data.media, '미디어 ID', 32, true);
  check(!media || numeric(media), 'Instagram 미디어 ID는 숫자만 입력하세요.');
  check(['post', 'reel'].includes(data.type), '게시글 또는 릴스를 선택하세요.');
  check(Array.isArray(data.keywords) && data.keywords.length <= 20, '키워드는 20개까지 등록할 수 있습니다.');
  const keywords = [...new Set(data.keywords.map(k => field(k, '키워드', 50)))];
  const publicReplyEnabled = data.publicReplyEnabled === true;
  const lines = data.publicReplies ?? defaultPublicReplies;
  check(Array.isArray(lines) && lines.length <= 10, '공개 대댓글 문구는 최대 10개까지 등록할 수 있습니다.');
  const publicReplies = [...new Set(lines.map(value => {
    const line = field(value, '공개 대댓글', 200);
    check(!/[\r\n]/.test(line), '공개 대댓글은 문구마다 한 줄씩 입력하세요.');
    return line;
  }))];
  check(!publicReplyEnabled || publicReplies.length, '공개 대댓글 문구를 한 개 이상 입력하세요.');
  const word = field(data.word, '확인 문구', 20);
  check(!/[\r\n]/.test(word), '확인 문구는 한 줄로 입력하세요.');
  check(normalize(word) !== deleteRequest, '개인정보 삭제 요청 문구는 확인 문구로 지정할 수 없습니다.');
  return {
    media, type: data.type, keywords, word, publicReplyEnabled, publicReplies,
    title: field(data.title, '자동화 이름', 80),
    prompt: field(data.prompt, '팔로우 안내', 900),
    final: field(data.final, '발송 DM', 1000),
    enabled: data.enabled === true
  };
}

export function matches(rule, comment) {
  return !rule.keywords.length || rule.keywords.some(k => normalize(comment).includes(normalize(k)));
}

// Both the local preview and the live worker use this gate. Only an explicit
// boolean true from the profile API may release the protected message.
export function decide(rule, follows, { reply = false, reminded = false, word = rule.word } = {}) {
  if (follows === true) return { kind: 'final', text: rule.final };
  if (reply && follows !== false) return { kind: 'unavailable' };
  if (reply && reminded) return { kind: 'waiting' };
  return {
    kind: reply ? 'reminder' : 'prompt',
    text: rule.prompt + '\n\n“' + word + '”이라고 답장해 주세요.'
  };
}

// Preserve numeric IDs even when a webhook serializes a 64-bit ID as a number.
export function parseJSON(source) {
  return JSON.parse(source, (_, v, ctx) =>
    typeof v === 'number' && !Number.isSafeInteger(v) ? ctx.source : v);
}

function stamp(t) {
  const n = Number(t);
  if (!Number.isSafeInteger(n) || n < 1) return 0;
  return n < 1e11 ? n * 1000 : n;
}
function list(v) { return Array.isArray(v) ? v : v ? [v] : []; }

export function events(payload, account, now, username) {
  const results = [];
  for (const root of list(payload)) {
    if (root?.object !== 'instagram') continue;
    for (const entry of list(root.entry)) {
      if (!entry || String(entry.id) !== account) continue;
      for (const change of list(entry.changes ?? entry)) {
        if (change?.field !== 'comments') continue;
        for (const value of list(change.value)) {
          const user = String(value?.from?.id);
          const media = String(value?.media?.id ?? value?.media_id);
          const id = String(value?.id ?? value?.comment_id);
          const at = stamp(value?.timestamp ?? entry.time);
          if (![user, media, id].every(numeric) || user === account ||
              (username && String(value?.from?.username ?? '').toLowerCase() === username.toLowerCase()) ||
              !at || now - at >= 7 * day || at > now + 300000 ||
              ['STORY', 'AD', 'LIVE'].includes(value?.media?.media_product_type)) continue;
          results.push({ key: 'c:' + id, id, user, media, at, text: String(value.text ?? ''), kind: 'comment',
            nested: !!(value.parent_id || value.parent?.id) });
        }
      }
      for (const m of list(entry.messaging)) {
        const msg = m?.message;
        const user = String(m?.sender?.id);
        const at = stamp(m?.timestamp ?? entry.time);
        if (!numeric(user) || user === account || String(m?.recipient?.id) !== account ||
            !at || now - at >= day || at > now + 300000 || msg?.is_echo || msg?.is_deleted ||
            msg?.is_self || typeof msg?.mid !== 'string' || !msg.mid || !msg.text ||
            typeof msg.text !== 'string' || msg.text.length > 100) continue;
        results.push({ key: 'm:' + msg.mid, user, at, kind: 'reply', text: msg.text,
          target: typeof msg.reply_to?.mid === 'string' ? msg.reply_to.mid : '' });
      }
    }
  }
  return results;
}
