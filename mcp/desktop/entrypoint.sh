#!/bin/sh
# Starts the virtual screen, the window manager, VNC and one Chromium.
# Chromium runs with --no-sandbox because the container itself is the boundary.
set -e

export DISPLAY=:99
SCREEN="${SCREEN:-1280x800x24}"

Xvfb :99 -screen 0 "$SCREEN" -nolisten tcp >/tmp/xvfb.log 2>&1 &
sleep 1

fluxbox >/tmp/fluxbox.log 2>&1 &

x11vnc -display :99 -forever -shared -nopw -rfbport 5900 -quiet >/tmp/x11vnc.log 2>&1 &

exec chromium \
  --no-sandbox \
  --disable-dev-shm-usage \
  --disable-gpu \
  --no-first-run \
  --remote-debugging-address=0.0.0.0 \
  --remote-debugging-port=9222 \
  --user-data-dir=/home/bot/.chromium \
  --start-maximized \
  about:blank
