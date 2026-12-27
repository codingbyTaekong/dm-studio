import { randomBytes } from 'node:crypto';
import { Instagram, GraphError } from './instagram.js';
import { check, InputError, numeric } from './rules.js';

export function publicOrigin(value) {
  if (!value) return '';
  check(URL.canParse(value), 'PUBLIC_URL에 HTTPS 주소를 입력하세요.');
  const url = new URL(value);
  check(url.protocol === 'https:' && !url.username && !url.password &&
    url.pathname === '/' && !url.search && !url.hash, 'PUBLIC_URL에는 HTTPS 도메인만 입력하세요.');
  return url.origin;
}

// One operator, one pending login per installation. A restart invalidates all pending states.
export function unifiedLogin({ config, request, origin, save, now = Date.now }) {
  let pending, busy = false, result = '';
  function status() {
    if (pending && pending.until <= now()) {
      pending = undefined;
      result = '로그인 유효 시간이 지났습니다. 다시 연결하세요.';
    }
    return {appId:config.appId || '', configId:config.configId || '',
      pending:!!pending || busy, message:result};
  }

  function start(input) {
    check(!busy, '이미 계정을 확인하고 있습니다.');
    check(!config.account || config.login === 'unified', '기존 로그인 방식으로 다시 연결하세요.');
    const base = publicOrigin(origin());
    check(base, '먼저 고정 HTTPS 주소를 연결하세요.');
    const appId = String(input.appId || config.appId || '').trim();
    const configId = String(input.configId || config.configId || '').trim();
    const secret = String(input.secret || config.secret || '').trim();
    const username = String(input.username || config.username || '').trim().replace(/^@/, '');
    check(numeric(appId) && numeric(configId), 'Meta 앱 ID와 구성 ID를 입력하세요.');
    check(!config.appId || config.appId === appId, '이 설치에 연결된 Meta 앱 ID를 사용하세요.');
    check(/^[a-f0-9]{32}$/i.test(secret), 'Meta 앱 시크릿을 확인하세요.');
    check(/^[a-zA-Z0-9._]{1,30}$/.test(username), '연결할 Instagram 사용자 이름을 입력하세요.');
    const state = randomBytes(32).toString('hex');
    const redirect = base + '/auth/callback';
    pending = { state, appId, configId, username, secret, redirect, until:now() + 600000 };
    result = 'Meta에서 계정과 권한을 확인해 주세요. 10분 안에 완료하세요.';
    const url = new URL('https://www.facebook.com/dialog/oauth');
    url.search = new URLSearchParams({ client_id:appId, config_id:configId, redirect_uri:redirect,
      response_type:'code', prompt:'login', display:'popup', state });
    return {url:url.href};
  }

  async function complete(query) {
    status();
    if (!pending || query.get('state') !== pending.state) return 403;
    const login = pending;
    pending = undefined;
    busy = true;
    try {
      const code = query.get('code');
      check(code && !query.has('error'), '로그인 승인이 취소되었습니다.');
      check(login.redirect === publicOrigin(origin()) + '/auth/callback', '공개 주소가 변경되었습니다. 로그인부터 다시 진행하세요.');
      result = 'Instagram 계정과 웹훅 구독을 확인하고 있습니다.';
      const endpoint = new URL('https://graph.facebook.com/v27.0/oauth/access_token');
      endpoint.search = new URLSearchParams({client_id:login.appId,client_secret:login.secret,
        redirect_uri:login.redirect,code});
      const res = await request(endpoint,{redirect:'error',signal:AbortSignal.timeout(15000)});
      const token = (await res.json()).access_token;
      check(res.ok && typeof token === 'string' && token, '토큰을 발급받지 못했습니다. 앱 설정과 리디렉션 URL을 확인하세요.');
      const ig = new Instagram(token,null,request,'unified');
      const me = await ig.me(login.username);
      check(!config.account || me.account === config.account, '다른 Instagram 계정으로 변경할 수 없습니다.');
      ig.account = me.account;
      const business = await ig.call('me',{fields:'client_business_id'});
      check(numeric(String(business.client_business_id)), '연결한 비즈니스 포트폴리오를 확인하세요.');
      await ig.subscribe();
      save({...me, token, secret:login.secret, appId:login.appId,configId:login.configId,
        businessId:String(business.client_business_id),login:'unified',subscribed:true,connectedAt:now()});
      result = '계정 연결과 댓글·메시지 구독을 완료했습니다.';
      return 200;
    } catch (err) {
      result = err instanceof InputError || err instanceof GraphError ? err.message :
        '연결을 완료하지 못했습니다. 네트워크와 앱 설정을 확인한 뒤 다시 시도하세요.';
      return 400;
    } finally { busy = false; }
  }
  return { start, complete, status };
}
