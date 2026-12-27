import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { check } from './rules.js';

const ngrokUrl = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.ngrok(?:-free)?\.(?:app|dev|io)$/;
export class NgrokTunnel {
  constructor(configFile, run = spawn, binary) {
    this.configFile = configFile;
    this.run = run;
    this.binary = binary || process.env.NGROK_BIN || ['/opt/homebrew/bin/ngrok','/usr/local/bin/ngrok','/usr/bin/ngrok'].find(p=>existsSync(p));
    this.delay = 5000;
  }
  state() {
    return { provider:'ngrok', running:!!(this.child || this.retry), url:this.url || '', error:this.error || '' };
  }
  start(port, origin = '') {
    check(typeof origin === 'string' && (!origin || ngrokUrl.test(origin)), 'ngrok의 HTTPS 도메인만 입력하세요. 경로와 포트는 제외하세요.');
    check(!this.child && !this.retry, 'ngrok이 이미 실행 중입니다.');
    check(this.binary, 'ngrok을 설치하세요.');
    check(Number.isInteger(port) && port > 0 && port <= 65535, '웹훅 포트를 확인하세요.');
    const args = ['http', 'http://127.0.0.1:' + port, '--inspect=false', '--log=stdout', '--log-format=json'];
    if (origin) args.push('--url',origin);
    if (this.configFile && existsSync(this.configFile)) args.push('--config',this.configFile);
    const child = this.run(this.binary, args, {stdio:['ignore','pipe','pipe']});
    this.child = child;
    this.error = '';
    let errorCode = '';
    for (const stream of [child.stdout,child.stderr]) {
      let pending = '';
      stream.on('data', bytes => {
        if(this.child !== child) return;
        const lines = (pending + bytes.toString()).split('\n');
        pending = lines.pop().slice(-16384);
        for(const line of lines) {
          const code = line.match(/ERR_NGROK_\d+/);
          if (code) errorCode = code[0];
          let record;
          try { record = JSON.parse(line); } catch { continue; }
          if (record.msg === 'started tunnel' && ngrokUrl.test(record.url)) {
            if (origin && record.url !== origin) {
              errorCode = '등록한 주소와 다른 주소가 반환됐습니다.';
              child.kill('SIGTERM');
              return;
            }
            this.url = record.url;
            this.error = '';
            this.delay = 5000;
          }
          if (record.msg === 'failed to reconnect session') {
            this.url = '';
            this.error = 'ngrok 재연결 중 ' + errorCode;
          }
        }
      });
    }
    const failed = () => {
      if (this.child !== child) return;
      this.child = null;
      this.url = '';
      this.error = ('ngrok 연결 실패 ' + errorCode).trim() + ' · 재시도 대기 중';
      this.retry = setTimeout(() => {
        this.retry = null;
        this.start(port, origin);
      }, this.delay);
      this.retry.unref();
      this.delay = Math.min(300000,this.delay*2);
    };
    child.once('error',failed);
    child.once('exit',failed);
  }
  stop() {
    clearTimeout(this.retry);
    this.retry = null;
    const child = this.child;
    this.child = null;
    this.url = this.error = '';
    this.delay = 5000;
    child?.kill('SIGTERM');
  }
}
