#!/bin/zsh
set -eu
umask 077
cd "${0:A:h:h}"
root="$PWD"
domain="gui/$(id -u)"
label="local.dmstudio.selfhosted"
plist="$root/.local/$label.plist"
loginFile="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$root/.local"
function stop_dm_studio() {
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    launchctl bootout "$domain/$label"
    for i in {1..30}; do
      if ! launchctl print "$domain/$label" >/dev/null 2>&1; then break; fi
      sleep 0.2
    done
  fi
}
function make_dm_plist() {
  node --input-type=module - "$label" "$root" <<'NODE'
import {writeFileSync} from 'node:fs';
const [, , Label, root] = process.argv;
writeFileSync(root+'/.local/'+Label+'.plist',JSON.stringify({
  Label, ProgramArguments:[process.execPath,'--env-file-if-exists=.env',root+'/src/server.js'],
  WorkingDirectory:root, RunAtLoad:true, KeepAlive:{SuccessfulExit:false}, ThrottleInterval:15,
  StandardOutPath:root+'/.local/service.log', StandardErrorPath:root+'/.local/error.log'
}),{mode:0o600});
NODE
  plutil -convert xml1 "$plist"
}
case "${1:-}" in
  start|install)
    if [[ -e "/Library/LaunchDaemons/$label.plist" ]] || launchctl print "system/$label" >/dev/null 2>&1; then
      echo '부팅 서비스가 등록되어 있습니다. 먼저 부팅 자동 시작을 해제하세요.' >&2
      exit 1
    fi
    make_dm_plist
    stop_dm_studio
    if [[ "$1" == install ]]; then
      mkdir -p "$HOME/Library/LaunchAgents"
      cp "$plist" "$loginFile"
      plist="$loginFile"
    fi
    launchctl bootstrap "$domain" "$plist"
    for i in {1..25}; do
      if curl --noproxy '*' --silent --fail http://127.0.0.1:4310/ >/dev/null; then
        echo 'DM Studio 실행 중  http://127.0.0.1:4310/'
        exit 0
      fi
      sleep 0.2
    done
    echo '서버가 시작되지 않았습니다. .local/error.log 파일을 확인하세요.' >&2
    exit 1
    ;;
  stop) stop_dm_studio ;;
  remove)
    stop_dm_studio
    if [[ -f "$loginFile" ]]; then rm "$loginFile"; fi ;;
  *) echo '사용법  service.zsh start | stop | install | remove'; exit 1;;
esac
