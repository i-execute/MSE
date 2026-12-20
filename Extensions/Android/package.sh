#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

echo "Packaging MSE for Android..."
rm -f mse-android.xpi mse-android.zip

zip -r -FS mse-android.zip manifest.json background.js content.js theme.css popup.html popup.js popup.css icons/
cp mse-android.zip mse-android.xpi
echo "Successfully built mse-android.xpi and mse-android.zip"
