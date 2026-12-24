#!/bin/bash
# Universal Node-API module: one binary for Apple Silicon and Intel, any Electron version.
set -euo pipefail
cd "$(dirname "$0")/.."
include="$(node -p "require('path').resolve(process.execPath, '../../include/node')")"
mkdir -p native/build
clang++ -std=c++17 -fobjc-arc -O2 -Wall -Werror=objc-method-access -bundle -undefined dynamic_lookup \
  -arch arm64 -arch x86_64 -mmacosx-version-min=11.0 \
  -DNODE_GYP_MODULE_NAME=touchid -DNAPI_VERSION=8 -I "$include" \
  -framework Cocoa -framework LocalAuthentication -weak_framework LocalAuthenticationEmbeddedUI \
  native/touchid.mm -o native/build/touchid.node
codesign --force --sign - native/build/touchid.node
lipo -info native/build/touchid.node
