FROM node:26.15.0-alpine@sha256:df75aada7d777a1df91caffb68473c444bd6c9704280d878e6d66b4f638a58d3 AS base
WORKDIR /app
RUN npm install --global npm@12.2.3 --no-audit --no-fund
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/probe/package.json packages/probe/

FROM base AS build
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY apps/web/ apps/web/
RUN npm run build

FROM base
ENV NODE_ENV=production
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /root/.npm
COPY --from=build /app/apps/web/build apps/web/build
COPY apps/web/src/ apps/web/src/
USER node
WORKDIR /app/apps/web
CMD ["node", "build/index.js"]
