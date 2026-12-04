FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/sim/package.json packages/sim/package.json
COPY packages/server/package.json packages/server/package.json
RUN npm ci
COPY packages/sim packages/sim
COPY packages/server packages/server
COPY tsconfig.json vite.config.ts index.html ./
RUN npm run build:server
ENV PORT=2567
ENV TICK_HZ=20
ENV SNAPSHOT_HZ=10
ENV RECONNECT_MS=20000
EXPOSE 2567
CMD ["node", "packages/server/dist/index.js"]
