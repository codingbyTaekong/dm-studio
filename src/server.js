import { unifiedLogin, publicOrigin } from './oauth.js';
import http from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { NgrokTunnel } from './tunnel.js';
import { spawn } from 'node:child_process';
import { Engine } from './engine.js';
import { InputError, check, parseJSON } from './rules.js';
import { GraphError, Instagram } from './instagram.js';

const host = '127.0.0.1';
// Public content is restricted to these static files, separate from the operator UI.
const notices = new Map([
  ['/privacy', ['privacy.html', 'text/html']],
  ['/data-deletion', ['data-deletion.html', 'text/html']],
  ['/notices.css', ['notices.css', 'text/css']]
]);
const types = { '/': 'text/html', '/app.js': 'text/javascript', '/styles.css': 'text/css', '/mark.svg': 'image/svg+xml', '/rules.js': 'text/javascript' };

function equal(a, b) {
  const left = Buffer.from(a || ''), right = Buffer.from(b || '');
  return left.length === right.length && timingSafeEqual(left, right);
}
async function read(req, limit) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    check(size <= limit, '요청 용량이 너무 큽니다.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
function json(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function listen(handler) {
  return http.createServer({ requestTimeout: 20000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    try {
      await handler(req, res);
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof InputError || e instanceof GraphError) return json(res, 400, { error: e.message });
      if (e instanceof SyntaxError) return json(res, 400, { error: '잘못된 JSON 형식입니다.' });
      console.error('요청 처리 실패', e.name, e.code);
      json(res, 500, { error: '내부 오류가 발생했습니다. 서버 상태를 확인하세요.' });
    }
  });
}

export function createApp(directory, request = fetch, options = {}) {
  const base = publicOrigin(options.publicUrl);
  const {contact,noticeDate} = options;
  const published = !!(contact && noticeDate);
  if (contact || noticeDate) {
    check(/^[A-Za-z0-9_][A-Za-z0-9_.]{0,29}$/.test(contact || '') &&
      /^\d{4}-\d{2}-\d{2}$/.test(noticeDate || '') &&
      Number.isFinite(Date.parse(noticeDate)) &&
      new Date(noticeDate).toISOString().slice(0,10) === noticeDate, 'NOTICE_CONTACT와 NOTICE_DATE를 함께 설정하세요.');
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'settings.json');
  const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) :
    { verify: randomBytes(32).toString('hex'), subscribed: false };
  function persist(values) {
    const next = { ...config, ...values };
    writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    Object.assign(config, next);
  }
  if (!existsSync(file)) persist({});
  const tunnel = new NgrokTunnel(join(directory, 'ngrok.yml'));
  let awake;
  function startTunnel(origin = config.ngrokUrl || '') {
    tunnel.start(hook.address().port, origin);
    if (process.platform === 'darwin' && existsSync('/usr/bin/caffeinate')) {
      awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {stdio:'ignore'});
      awake.once('error', () => console.error('잠자기 방지 실행 실패'));
    }
  }
  function stopTunnel() {
    tunnel.stop();
    awake?.kill('SIGTERM');
    awake = undefined;
  }
  const graph = new Instagram(config.token, config.account, request, config.login);
  const originForLogin = () => base || (config.ngrokUrl && tunnel.state().url === config.ngrokUrl ? config.ngrokUrl : '');
  const oauth = unifiedLogin({ config, request, origin:originForLogin, save(values) {
    persist(values);
    Object.assign(graph, {account:values.account,login:values.login,token:values.token});
  }});
  const engine = new Engine(join(directory, 'events.sqlite'), config, graph);
  const drain = () => engine.drain().catch(e => console.error('작업 처리 실패', e.name, e.code));
  let lastEvent, lastFailure, lastComment, lastReply;
  const hook = listen(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = url.searchParams;
    if (url.pathname === '/auth/callback' && req.method === 'GET') {
      const code = await oauth.complete(q);
      // Keep authorization codes out of the final location. Never return internal diagnostics.
      if (code === 403) return json(res,403,{});
      res.writeHead(303,{Location:code === 200 ? '/auth/done' : '/auth/failed'});
      return res.end();
    }
    if (req.method === 'GET' && ['/auth/done','/auth/failed'].includes(url.pathname)) {
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});
      return res.end(url.pathname === '/auth/done' ? '연결을 완료했습니다. 이 탭을 닫고 DM Studio로 돌아가세요.' :
        '연결을 완료하지 못했습니다. DM Studio의 연결 설정을 확인하세요.');
    }
    const notice = published && notices.get(url.pathname);
    if (notice) {
      if (!['GET','HEAD'].includes(req.method)) return json(res, 405, {});
      const [asset, type] = notice;
      const content = Buffer.from(readFileSync(new URL('../public/' + asset, import.meta.url),'utf8')
        .replaceAll('{{contact}}',contact).replaceAll('{{date}}',noticeDate));
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Content-Length': content.length,
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
      return res.end(req.method === 'HEAD' ? undefined : content);
    }
    if (url.pathname !== '/webhook') return json(res, 404, {});
    if (req.method === 'GET') {
      if (q.get('hub.mode') !== 'subscribe' || !q.get('hub.challenge') ||
          !equal(q.get('hub.verify_token'), config.verify)) return json(res, 403, {});
      persist({ verifiedAt: Date.now() });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(q.get('hub.challenge'));
    }
    if (req.method !== 'POST') return json(res, 405, {});
    if (!config.secret) return json(res, 503, {});
    const raw = await read(req, 1024 * 1024);
    const signature = 'sha256=' + createHmac('sha256', config.secret).update(raw).digest('hex');
    if (!equal(req.headers['x-hub-signature-256'], signature)) {
      lastFailure = Date.now();
      return json(res, 403, {});
    }
    const payload = parseJSON(raw.toString('utf8'));
    lastEvent = Date.now();
    if (config.subscribed) {
      const received = engine.enqueue(payload);
      if (received.has('comment')) lastComment = lastEvent;
      if (received.has('reply')) lastReply = lastEvent;
    }
    json(res, 200, { ok: true });
    setImmediate(drain);
  });

  function status() {
    return {
      oauth:oauth.status(), publicUrl:originForLogin(), customOrigin:!!base, noticesPublished:published,
      tunnel: {...tunnel.state(), fixedUrl: config.ngrokUrl || ''}, account: config.account, username: config.username, subscribed: config.subscribed,
      login: graph.login, secretSaved: !!config.secret, lastComment, lastReply,
      verifiedAt: config.verifiedAt, connectedAt: config.connectedAt, lastEvent, lastFailure,
      queued: engine.get("SELECT count(*) AS n FROM jobs WHERE state IN ('queued','sending')").n,
      waiting: engine.get('SELECT count(*) AS n FROM pending').n,
      rules: engine.rules(), hookPort: hook.address()?.port
    };
  }
  const admin = listen(async (req, res) => {
    const port = admin.address().port;
    const hostname = req.headers.host;
    const origin = req.headers.origin;
    // An SSH client may preserve its own local port in the Host header.
    const localHosts = [`localhost:${port}`, `${host}:${port}`];
    if (port === 4310) localHosts.push('127.0.0.1:14310');
    if (!localHosts.includes(hostname) ||
        (origin && origin !== 'http://' + hostname) || req.headers['x-forwarded-for'] ||
        req.headers['cf-connecting-ip'] || req.headers.forwarded) return json(res, 403, {});
    const path = req.url;
    if (req.method === 'GET' && Object.hasOwn(types, path)) {
      if (path === '/') res.setHeader('Content-Security-Policy',
        "default-src 'self'; img-src 'self' https://*.cdninstagram.com https://*.fbcdn.net; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
      const asset = path === '/rules.js' ? './rules.js' : '../public' + (path === '/' ? '/index.html' : path);
      const bytes = readFileSync(new URL(asset, import.meta.url));
      res.writeHead(200, { 'Content-Type': types[path] + '; charset=utf-8' });
      return res.end(bytes);
    }
    if (req.method !== 'POST' || req.headers['x-dm-local'] !== '1' ||
      !req.headers['content-type']?.startsWith('application/json')) return json(res, 403, {});
    const data = JSON.parse((await read(req, 65536)).toString('utf8'));
    check(data && typeof data === 'object', '입력값을 확인하세요.');
    switch (path) {
      case '/api/status': return json(res, 200, status());
      case '/api/oauth/start': return json(res,200,oauth.start(data));
      case '/api/tunnel/start': {
        check(!base, 'PUBLIC_URL이 이미 설정돼 있습니다.');
        const origin = data.url ?? config.ngrokUrl ?? '';
        startTunnel(origin);
        persist({autoTunnel:true, ngrokUrl:origin,
          ...(origin !== config.ngrokUrl ? {verifiedAt:null} : {})});
        return json(res, 200, status());
      }
      case '/api/tunnel/stop':
        stopTunnel();
        persist({autoTunnel:false});
        return json(res, 200, status());
      case '/api/save': return json(res, 200, engine.save(data));
      case '/api/remove':
        check(typeof data.id === 'string', '자동화를 선택하세요.');
        engine.remove(data.id);
        return json(res, 200, status());
      case '/api/history': return json(res, 200, engine.history());
      case '/api/verify-token': return json(res, 200, { token: config.verify });
      case '/api/app-secret': {
        check(!config.account, '연결된 계정은 계정 설정에서 시크릿을 변경하세요.');
        check(typeof data.secret === 'string' && /^[a-fA-F0-9]{32}$/.test(data.secret), '앱 시크릿을 확인하세요.');
        persist({ secret: data.secret });
        return json(res, 200, { saved: true });
      }
      case '/api/connect': {
        check(!oauth.status().pending, '진행 중인 Meta 로그인을 먼저 완료하세요.');
        const token = data.token?.trim() || config.token;
        const secret = data.secret?.trim() || config.secret;
        check(token && secret, 'Instagram 액세스 토큰과 Meta 앱 시크릿을 입력하세요.');
        const login = data.login ?? graph.login;
        check(!config.account || login === graph.login, '기존 연결과 동일한 로그인 방식을 선택하세요.');
        const expected = String(data.username || '').trim().replace(/^@/, '');
        const me = await new Instagram(token, null, request, login).me(expected);
        check(!config.account || me.account === config.account,
          '다른 계정의 토큰입니다. 기존 계정의 토큰을 사용하세요.');
        persist({ ...me, login, token, secret, connectedAt: Date.now() });
        Object.assign(graph, { login, token, account: me.account });
        return json(res, 200, status());
      }
      case '/api/subscribe':
        check(config.account, 'Instagram을 먼저 연결하세요.');
        await graph.subscribe();
        persist({ subscribed: true });
        return json(res, 200, status());
      case '/api/media':
        check(config.account, 'Instagram을 먼저 연결하세요.');
        return json(res, 200, await graph.media(data.after));
      case '/api/media/cover': {
        const rule = typeof data.id === 'string' && engine.rule(data.id);
        check(config.account && rule?.media && rule.media === data.media, '저장한 게시물을 확인하세요.');
        return json(res, 200, await graph.cover(rule.media));
      }
      default: return json(res, 404, {});
    }
  });
  hook.on('listening', () => {
    if (!base && config.autoTunnel) {
      try { startTunnel(); } catch (e) { tunnel.error = e.message; }
    }
  });
  hook.on('close', stopTunnel);
  return { hook, admin, engine, drain, tunnel, stopTunnel };
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const directory = process.env.INSTA_DATA || fileURLToPath(new URL('../.local/', import.meta.url));
  const app = createApp(directory, fetch, { publicUrl:process.env.PUBLIC_URL,
    contact:process.env.NOTICE_CONTACT, noticeDate:process.env.NOTICE_DATE });
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => {
    app.stopTunnel();
    app.admin.close();
    app.hook.close();
    const wait = setInterval(() => {
      if (!app.engine.busy) {
        clearInterval(wait);
        app.engine.db.close();
        process.exit(0);
      }
    }, 100);
  });
  const adminPort = Number(process.env.ADMIN_PORT || 4310);
  const hookPort = Number(process.env.HOOK_PORT || 4311);
  app.admin.listen(adminPort, host, () => {
    app.hook.listen(hookPort, host, () => {
      app.engine.recover();
      app.drain();
      setInterval(app.drain, 5000).unref();
      setInterval(() => app.engine.cleanup(), 3600000).unref();
      console.log(`관리 화면 http://${host}:${adminPort}   웹훅 http://${host}:${hookPort}/webhook`);
    });
  });
}
