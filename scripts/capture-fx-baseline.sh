#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

out_dir="${1:-web/visual-baseline/javafx}"
mvn test -Dtest=JavaFxVisualBaselineCapture -DcaptureBaseline=true -DbaselineOutDir="$out_dir" -q
echo "Captured JavaFX baseline screenshots to $out_dir"
ls -la "$out_dir"
