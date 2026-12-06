#!/bin/sh
# Run the WebStorm CLI inspector one file at a time.
#
# The container caps the data segment at 2 GB, which is not enough for WebStorm
# to index a whole folder, so each source file gets its own inspector run. The
# aggregated result lives in docs/inspection/.
set -u
PROJECT_DIR=$(cd "$1" && pwd)
OUT_DIR="$2"
shift 2

export JAVA_HOME=/workspace/tools/webstorm/jbr
export WEBSTORM_VM_OPTIONS=/workspace/tools/webstorm-custom.vmoptions

mkdir -p "$OUT_DIR"
for file in "$@"; do
  name=$(basename "$file")
  target="$OUT_DIR/$name.d"
  rm -rf "$target"
  rm -rf /workspace/tmp/ws-config /workspace/tmp/ws-system /workspace/tmp/ws-log
  /workspace/tools/webstorm/bin/inspect.sh "$PROJECT_DIR" -e "$target" -d "$file" -v1 \
    > "$OUT_DIR/$name.log" 2>&1
  problems=$(grep -c "<problem>" "$target"/*.xml 2>/dev/null | awk -F: '{s+=$2} END {print s+0}')
  echo "$name: $problems problems"
done
