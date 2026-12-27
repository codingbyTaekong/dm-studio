import { check, numeric, parseJSON } from './rules.js';

const imageFields = 'media_type,media_url,thumbnail_url';
const coverFields = 'id,' + imageFields + ',children.limit(1){' + imageFields + '}';

// Meta's image URLs expire. Return only an image candidate to the local UI, never a movie.
function thumbnail(media) {
  const first = media.children?.data?.[0];
  for (const item of [first, media]) {
    if (!item) continue;
    for (const value of [item.thumbnail_url, item.media_type !== 'VIDEO' && item.media_url]) {
      if (!value || !URL.canParse(value)) continue;
      const u = new URL(value);
      if (u.protocol !== 'https:' || u.port || u.username || u.password ||
          !/\.(?:cdninstagram\.com|fbcdn\.net)$/.test(u.hostname) ||
          /\.(?:mp4|mov|m4v|m3u8|webm)$/i.test(u.pathname)) continue;
      return u.href;
    }
  }
  return '';
}

export class GraphError extends Error {
  constructor(status, code, transient) {
    const help = code === 190 ? '액세스 토큰을 다시 발급하세요.' :
      [10, 200].includes(code) ? '앱 권한과 계정 연결을 확인하세요.' :
      transient ? '잠시 후 다시 확인하세요.' : '앱 설정과 요청 대상을 확인하세요.';
    super(`Meta API 오류 (HTTP ${status}${code ? ', 코드 ' + code : ''}). ${help}`);
    this.code = code;
    this.transient = transient;
    this.status = status;
  }
}

export class Instagram {
  constructor(token, account, request = fetch, login = 'instagram') {
    check(['instagram', 'unified'].includes(login), '지원하지 않는 로그인 방식입니다.');
    this.login = login;
    this.token = token;
    this.account = account;
    this.request = request;
  }

  async call(path, query = {}, body) {
    const host = this.login === 'unified' ? 'graph.facebook.com' : 'graph.instagram.com';
    const url = new URL('https://' + host + '/v27.0/' + path);
    url.search = new URLSearchParams(query);
    let res, data;
    try {
      res = await this.request(url, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
      });
      data = parseJSON(await res.text());
    } catch {
      throw new GraphError(res?.status || 0, 0, true);
    }
    if (!res.ok || data?.error) {
      const code = Number(data?.error?.code) || 0;
      throw new GraphError(res.status, code, res.status >= 500 || res.status === 429 ||
        data?.error?.is_transient || [1, 2, 4, 17, 32, 613].includes(code));
    }
    return data;
  }

  async me(expected = '') {
    if (this.login === 'unified') {
      // /me is a business integration system user, not the IG professional account.
      const assigned = await this.call('me/assigned_instagram_accounts', { fields: 'id,username', limit: '100' });
      const accounts = assigned.data ?? [];
      check(accounts.length, '이 토큰에 할당된 Instagram 계정이 없습니다.');
      check(expected || (accounts.length === 1 && !assigned.paging?.next),
        '계정이 여러 개입니다. 연결할 Instagram 사용자 이름을 입력하세요.');
      const result = expected ? accounts.find(a => a.username?.toLowerCase() === expected.toLowerCase()) : accounts[0];
      check(result?.username && numeric(String(result.id)), '선택한 Instagram 계정이 토큰에 할당되어 있지 않습니다.');
      return { account: String(result.id), username: result.username };
    }
    const response = await this.call('me', { fields: 'user_id,username' });
    const result = response?.data?.[0] ?? response;
    const account = String(result?.user_id ?? result?.id);
    check(numeric(account) && result.username, 'Instagram 계정을 확인할 수 없습니다.');
    check(!expected || result.username.toLowerCase() === expected.toLowerCase(), '토큰과 Instagram 사용자 이름이 다릅니다.');
    return { account, username: result.username };
  }

  async subscribe() {
    const result = await this.call(this.account + '/subscribed_apps', { subscribed_fields: 'comments,messages' }, {});
    check(result.success === true, 'Meta 웹훅 구독을 확인하지 못했습니다.');
  }

  async media(after) {
    const result = await this.call(this.account + '/media', {
      fields: coverFields + ',caption,media_product_type,permalink,timestamp',
      limit: '40', ...(after ? { after } : {})
    });
    return {
      items: result.data.filter(m => ['FEED','REELS'].includes(m.media_product_type)).map(m => ({
        media: String(m.id), type: m.media_product_type === 'REELS' ? 'reel' : 'post',
        thumbnail: thumbnail(m), carousel: m.media_type === 'CAROUSEL_ALBUM',
        title: (m.caption || '').split('\n')[0].slice(0,80) || String(m.id),
        date: m.timestamp?.slice(0,10), link: m.permalink
      })),
      after: result.paging?.next ? result.paging.cursors?.after : ''
    };
  }

  async cover(id) {
    check(numeric(id), '미디어 ID를 확인하세요.');
    const item = await this.call(id, { fields: coverFields + ',owner{id}' });
    return { thumbnail: String(item.id) === id && String(item.owner?.id) === this.account ? thumbnail(item) : '' };
  }

  async follows(user) {
    try {
      const data = await this.call(user, { fields: 'is_user_follow_business' });
      return typeof data.is_user_follow_business === 'boolean' ? data.is_user_follow_business : null;
    } catch (e) {
      // A comment alone commonly lacks profile consent. Never treat errors as a follow.
      if (e instanceof GraphError && !e.transient && e.code !== 190 && [400,403].includes(e.status)) return null;
      throw e;
    }
  }

  async replyToComment(commentId, message) {
    check(numeric(commentId), '댓글 ID를 확인하세요.');
    const data = await this.call(commentId + '/replies', {}, { message });
    if (!numeric(String(data?.id))) throw new GraphError(200, 0, true);
  }

  async send(recipient, text) {
    const data = await this.call(this.account + '/messages', {}, { recipient, message: { text } });
    if (!data?.message_id) throw new GraphError(200, 0, true);
    return { id: String(data.message_id), user: String(data.recipient_id ?? '') };
  }
}
