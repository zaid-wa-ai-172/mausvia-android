# The MCP server itself, for a free host or a VPS.
# Build from the repository root:  docker build -f mcp/Dockerfile -t mausvia-mcp .
# This image has no Chromium: the browser tools need Playwright, which is too
# heavy for the small free plans. Model and connector tools work as they are.
FROM node:22-slim

ENV NODE_ENV=production \
    MAUSVIA_MCP_HOST=0.0.0.0 \
    MAUSVIA_MCP_PORT=8765 \
    MAUSVIA_STATE_DIR=/data

WORKDIR /app/mcp
COPY mcp/ /app/mcp/

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 8765
CMD ["node", "server.js", "--http", "--host", "0.0.0.0", "--port", "8765"]
