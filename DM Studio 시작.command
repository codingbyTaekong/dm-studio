#!/bin/zsh
set -eu
cd "${0:A:h}"
if ! curl --noproxy '*' -fs http://127.0.0.1:4310/ | grep -q 'DM Studio'; then
  if ! command -v node >/dev/null; then
    export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
    if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
      source "$HOME/.nvm/nvm.sh"
    fi
  fi
  zsh scripts/service.zsh start
fi
open http://127.0.0.1:4310/
