# Per-bot Linux desktop for the Mausvia MCP server.
# Build:  docker build -t mausvia-desktop:latest mcp/desktop
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    LANG=C.UTF-8

RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb \
      x11vnc \
      fluxbox \
      chromium \
      scrot \
      xdotool \
      tini \
      ca-certificates \
      fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 1000 --shell /bin/bash bot

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh

USER bot
WORKDIR /home/bot

# 5900 is the VNC screen, 9222 is Chromium's DevTools endpoint.
EXPOSE 5900 9222

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
