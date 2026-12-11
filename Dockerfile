# AI City server: API + city UI (port 8787) and the game preview origin (port 8788).
# Machines run on Archil, so this image needs no Chromium/Playwright: the arcade installs its own inside a microVM.
FROM node:24-slim AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx vite build && npx tsc --noEmit -p .

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PORT=8787 PREVIEW_PORT=8788 AI_CITY_HOST=0.0.0.0
# tsx (a dev dependency) runs the TypeScript server, so keep the full install from the build stage.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/web/dist ./web/dist
COPY package.json tsconfig.json ./
COPY server ./server
COPY checks ./checks
COPY game ./game
COPY scripts ./scripts
# Run history (SQLite) lives here: mount a persistent volume at /app/data.
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8787 8788
CMD ["node", "--import", "tsx", "server/index.ts"]
