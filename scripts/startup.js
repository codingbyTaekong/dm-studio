import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const [mode, action] = process.argv.slice(2);
const allowed = mode === 'boot' ? ['check','install','remove','status'] :
  mode === 'login' ? ['check','install','remove','status','start','stop'] : [];
if (!allowed.includes(action)) {
  console.error('Usage: node scripts/startup.js boot|login install|status|remove|check');
  process.exit(2);
}
const cwd = fileURLToPath(new URL('../', import.meta.url));
const win = process.platform === 'win32';
if (!win && process.platform !== 'darwin') {
  console.error('자동 시작 등록은 macOS와 Windows에서 지원합니다. 직접 실행하려면 npm start를 사용하세요.');
  process.exit(2);
}
const exe = win ? join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe') : '/bin/zsh';
const args = win ? ['-NoLogo','-NoProfile','-File','scripts/windows-service.ps1',
  '-Mode',mode,'-Action',action,'-NodePath',process.execPath] :
  [mode === 'boot' || ['check','status'].includes(action) ? 'scripts/boot-macos.zsh' : 'scripts/service.zsh',action];
const result = spawnSync(exe,args,{cwd,stdio:'inherit'});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
