#!/usr/bin/env bash
set -euo pipefail

if ffmpeg -version >/dev/null 2>&1 && ffprobe -version >/dev/null 2>&1; then
  exit 0
fi

# Use the runner's Ubuntu mirrors and signing keys without refreshing unrelated feeds.
sources=/etc/apt/sources.list.d/ubuntu.sources
if [[ ! -s "$sources" ]]; then
  echo "::error::Missing or empty Ubuntu APT source file: $sources" >&2
  exit 1
fi

apt=(sudo apt-get -o "Dir::Etc::sourcelist=$sources" -o "Dir::Etc::sourceparts=-")
"${apt[@]}" update --error-on=any
"${apt[@]}" install -y --no-install-recommends ffmpeg

ffmpeg -version
ffprobe -version
