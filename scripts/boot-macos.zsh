#!/bin/zsh
# System launchd registration. Only the fixed launchd setup runs with administrator rights.
set -euo pipefail
umask 077
cd "${0:A:h:h}"
label=local.dmstudio.selfhosted
owner="$(id -un)"
uidNumber="$(id -u)"
target="/Library/LaunchDaemons/$label.plist"
agent="$HOME/Library/LaunchAgents/$label.plist"
action="${1:-status}"
[[ "$(uname -s)" == Darwin && "$uidNumber" != 0 ]] || { echo '로그인한 macOS 사용자 계정에서 sudo 없이 실행하세요.' >&2; exit 1; }
if [[ "$action" == status ]]; then
  for domain in system "gui/$uidNumber"; do
    echo "$domain/$label"
    if launchctl print "$domain/$label" >/dev/null 2>&1; then
      launchctl print "$domain/$label" | awk '/^[[:space:]]*(state|pid|path) = / && !seen[$1]++'
    else echo '등록된 실행 항목 없음'; fi
  done
  exit 0
fi
[[ "$action" == install || "$action" == remove || "$action" == check ]] || { echo 'install | remove | check | status'; exit 2; }
if [[ -e "$target" ]]; then
  [[ "$(/usr/bin/plutil -extract UserName raw -o - "$target")" == "$owner" &&
     "$(/usr/bin/plutil -extract WorkingDirectory raw -o - "$target")" == "$PWD" ]] ||
    { echo '다른 설치가 이 부팅 서비스 이름을 사용 중입니다.' >&2; exit 1; }
elif [[ "$action" == remove ]]; then echo '이미 부팅 등록이 해제되어 있습니다.'; exit 0
fi
mkdir -p .local
if [[ "$action" != remove ]]; then
  if [[ "$action" == install && ! -e "$target" ]] && ! launchctl print "gui/$uidNumber/$label" >/dev/null 2>&1 &&
      /usr/sbin/lsof -nP -iTCP:4310-4311 -sTCP:LISTEN >/dev/null 2>&1; then
    echo '4310 또는 4311 포트가 사용 중입니다. 직접 실행한 서버를 먼저 종료하세요.' >&2
    exit 1
  fi
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
  if ! command -v node >/dev/null && [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    set +u
    source "$HOME/.nvm/nvm.sh" --no-use
    nvm use --silent default >/dev/null || nvm use --silent node >/dev/null
    set -u
  fi
  command -v node >/dev/null || { echo 'Node.js 24를 설치하세요.' >&2; exit 1; }
  node --check src/server.js
  xml=$(node --input-type=module - "$label" "$owner" "$PWD" "$HOME" <<'NODE' | /usr/bin/plutil -convert xml1 -o - -- -
import {readFileSync} from 'node:fs';
const [,,Label,UserName,root,HOME] = process.argv;
const [major,minor] = process.versions.node.split('.').map(Number);
if (major<22 || (major===22&&minor<16)) throw Error('Node.js 22.16 이상이 필요합니다.');
const hasEnv = JSON.parse(readFileSync('package.json')).scripts.start.includes('--env-file-if-exists');
const args = [process.execPath];
if (hasEnv) args.push('--env-file-if-exists=.env');
args.push(root+'/src/server.js');
console.log(JSON.stringify({
  Label, UserName, WorkingDirectory:root, ProgramArguments:args, RunAtLoad:true,
  KeepAlive:{SuccessfulExit:false}, ThrottleInterval:15, ExitTimeOut:25, Umask:63,
  EnvironmentVariables:{HOME,USER:UserName,PATH:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'},
  StandardOutPath:root+'/.local/service.log', StandardErrorPath:root+'/.local/error.log'
}));
NODE
)
  print -r -- "$xml" | /usr/bin/plutil -lint -- -
  if [[ "$action" == check ]]; then echo "부팅 설정 확인 완료 ($owner)"; exit 0; fi
  encoded="$(print -r -- "$xml" | /usr/bin/base64 | tr -d '\n')"
else
  encoded=''
fi
# Interpolate only fixed strings, a numeric uid and the base64-encoded plist into this shell.
program="action=$action; label=$label; uidN=$uidNumber; data=$encoded;"$'\n'"$(cat <<'ROOT'
set -eu
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
dest="/Library/LaunchDaemons/$label.plist"
if [ "$action" = remove ]; then
  if launchctl print "system/$label" >/dev/null 2>&1; then launchctl bootout "system/$label"; fi
  /bin/rm "$dest"
  exit 0
fi
tmp=$(mktemp -d /private/tmp/dmstudio.XXXXXXXX)
trap 'for f in "$tmp/new" "$tmp/old"; do if [ -f "$f" ]; then /bin/rm "$f"; fi; done; rmdir "$tmp"' EXIT
printf %s "$data" | /usr/bin/base64 -D > "$tmp/new"
plutil -lint "$tmp/new" >/dev/null
if [ -f "$dest" ]; then cp "$dest" "$tmp/old"; fi
install -o root -g wheel -m 644 "$tmp/new" "$dest"
if launchctl print "gui/$uidN/$label" >/dev/null 2>&1; then launchctl bootout "gui/$uidN/$label"; fi
if launchctl print "system/$label" >/dev/null 2>&1; then launchctl bootout "system/$label"; fi
for n in $(jot 40); do
  if ! lsof -nP -iTCP:4310-4311 -sTCP:LISTEN >/dev/null 2>&1; then break; fi
  sleep 0.25
done
if launchctl bootstrap system "$dest"; then
  for n in $(jot 50); do
    pid=$(launchctl print "system/$label" 2>/dev/null | awk '$1=="pid" {print $3;exit}')
    if [ -n "$pid" ] && lsof -a -nP -p "$pid" -iTCP:4310 -sTCP:LISTEN >/dev/null 2>&1 &&
       lsof -a -nP -p "$pid" -iTCP:4311 -sTCP:LISTEN >/dev/null 2>&1 &&
       curl -fsS --max-time 2 --noproxy '*' http://127.0.0.1:4310/ | grep -q 'DM Studio'; then exit 0; fi
    sleep 0.3
  done
  launchctl bootout "system/$label" || true
fi
if [ -f "$tmp/old" ]; then
  install -o root -g wheel -m 644 "$tmp/old" "$dest"
  launchctl bootstrap system "$dest" || true
else
  /bin/rm "$dest"
fi
echo '부팅 서비스 상태 확인에 실패했습니다.' >&2
exit 1
ROOT
)"
if /usr/bin/osascript - "$program" <<'APPLESCRIPT'
on run argv
  do shell script (item 1 of argv) with prompt "DM Studio 부팅 서비스 등록 또는 해제" with administrator privileges
end run
APPLESCRIPT
then
  if [[ "$action" == install && -f "$agent" ]]; then mv "$agent" ".local/$label.login-backup.plist"; fi
  echo "DM Studio 부팅 서비스 $action 완료"
else
  if [[ -f "$agent" ]] && ! launchctl print "gui/$uidNumber/$label" >/dev/null 2>&1 && ! launchctl print "system/$label" >/dev/null 2>&1; then
    launchctl bootstrap "gui/$uidNumber" "$agent"
  fi
  echo '인증 또는 등록이 완료되지 않았습니다.' >&2
  exit 1
fi
