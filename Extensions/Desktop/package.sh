#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

echo "Packaging MSE Desktop Extension..."
rm -f mse-desktop.xpi mse-desktop.zip

zip -r -FS mse-desktop.zip manifest.json background.js content.js theme.css popup.html popup.js popup.css options.html options.js options.css icons/
cp mse-desktop.zip mse-desktop.xpi
echo "Successfully built mse-desktop.xpi and mse-desktop.zip"
