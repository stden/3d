FROM node:26-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json ./
COPY server ./server
COPY src ./src
RUN npm run build:server

FROM node:26-alpine
WORKDIR /srv/3d.hara.center
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=builder /app/dist-server ./dist-server
RUN mkdir -p /srv/3d.hara.center/data && chown -R node:node /srv/3d.hara.center
USER node
ENV NODE_ENV=production
CMD ["node", "/srv/3d.hara.center/dist-server/index.js"]
