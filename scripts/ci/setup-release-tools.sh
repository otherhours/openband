#!/usr/bin/env bash
set -euo pipefail

# Install the official Linux x86-64 release archives into the CI workspace.
bin_dir=${1:?Pass the directory for the release binaries}
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT

download() {
  curl --fail --silent --show-error --location --retry 3 --max-time 180 \
    --proto '=https' --proto-redir '=https' --output "$2" "$1"
}

download https://github.com/denoland/deno/releases/download/v2.9.8/deno-x86_64-unknown-linux-gnu.zip "$work_dir/deno.zip"
mkdir -p "$bin_dir"
(
  cd "$work_dir"
  echo 'e890975bc2549807bbcc0b584ffafda72cc7c93349dd99c80483dd784f6c4609  deno.zip' | sha256sum -c -
  unzip -p deno.zip deno > deno
)
install -m 0755 "$work_dir/deno" "$bin_dir/"
if [[ ${2:-} == --deno-only ]]; then exit 0; fi

download https://github.com/supabase/cli/releases/download/v2.121.0/supabase_linux_amd64.tar.gz "$work_dir/supabase.tar.gz"
(
  cd "$work_dir"
  echo '4b481189efbdc57cf2d37bdee5f1a0d29574314398564b32a6dfb76c0fcf275f  supabase.tar.gz' | sha256sum -c -
  tar -xzf supabase.tar.gz supabase supabase-go
)
install -m 0755 "$work_dir/supabase" "$work_dir/supabase-go" "$bin_dir/"
