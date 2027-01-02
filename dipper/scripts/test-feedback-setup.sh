#!/usr/bin/env bash
# Offline wizard check: replace SSH and systemd, use a disposable service home.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
export PATH="$root:$PATH" HOME="$root"
mkdir -p "$root/.config/systemd/user"
touch "$root/.config/systemd/user/example-web.service" "$root/.config/systemd/user/unrelated-web.service"
cat >"$root/ssh" <<'SH'
#!/usr/bin/env bash
set -eu
case $* in *github_pat_test_*) exit 8;; esac
cmd=${!#}
if [[ $cmd == *'find /srv'* ]]; then
  echo 'example example-web.service'
  echo 'example unrelated-web.service'
else
  [[ $cmd == 'sudo -n -Hu example bash -c '* ]]
  bash -c "${cmd#sudo -n -Hu example }"
fi
SH
cat >"$root/systemctl" <<'SH'
#!/usr/bin/env bash
echo "$*" >> "$HOME/calls"
SH
chmod +x "$root/ssh" "$root/systemctl"
wizard=scripts/feedback-setup.sh
run() {
  bash "$wizard" example-host >"$root/output" 2>&1 || { echo "Wizard failed" >&2; exit 1; }
  ! grep -q 'github_pat_' "$root/output" || exit 1
}
run <<<$'\n'
file=$root/.config/dipper/feedback.env
[[ ! -e $file ]]
run <<<$'example-web.service\n\ngithub_pat_test_1\nno'
[[ $(wc -l <"$file") -eq 2 ]]
grep -qx 'DIPPER_PRIVATE_FEEDBACK_REPO=ask-dipper/feedback' "$file"
grep -qx 'DIPPER_PRIVATE_FEEDBACK_TOKEN=github_pat_test_1' "$file"
[[ $(find "$file" -perm 0600) == "$file" ]]
grep -qx 'EnvironmentFile=%h/.config/dipper/feedback.env' "$root/.config/systemd/user/example-web.service.d/feedback.conf"
[[ ! -e $root/.config/systemd/user/unrelated-web.service.d ]]
if grep -q restart "$root/calls"; then exit 1; fi
run <<<$'example-web.service\n\ngithub_pat_test_2\nRESTART'
grep -qx 'DIPPER_PRIVATE_FEEDBACK_TOKEN=github_pat_test_2' "$file"
grep -q 'try-restart example-web.service' "$root/calls"
# A step that fails leaves no copy of the token behind.
printf '#!/bin/sh\nexit 1\n' >"$root/mv"
chmod +x "$root/mv"
if bash "$wizard" example-host >"$root/output" 2>&1 <<<$'example-web.service\n\ngithub_pat_test_3\nno'; then exit 1; fi
if grep -rq github_pat_test_3 "$root/.config"; then
  echo "The token was left behind." >&2
  exit 1
fi
