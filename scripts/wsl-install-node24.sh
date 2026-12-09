#!/bin/sh
# Installs the latest Node 24.x into ~/.local/node24 without touching the system Node.
set -eu
mkdir -p ~/.local
cd /tmp
VER=$(curl -sS https://nodejs.org/dist/index.json | grep -o '"version":"v24[^"]*"' | head -1 | cut -d'"' -f4)
echo "version=$VER"
TARBALL="node-$VER-linux-x64.tar.xz"
curl -sSLO "https://nodejs.org/dist/$VER/$TARBALL"
tar -xJf "$TARBALL"
rm -rf ~/.local/node24
mv "node-$VER-linux-x64" ~/.local/node24
rm -f "$TARBALL"
~/.local/node24/bin/node -v
