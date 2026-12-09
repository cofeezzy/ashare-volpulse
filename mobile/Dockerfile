FROM node:24-bookworm-slim AS build
WORKDIR /app/mobile
RUN npm install --global pnpm@11.25.0
COPY mobile/package.json mobile/pnpm-lock.yaml mobile/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY src /app/src
COPY mobile ./
RUN node node_modules/typescript/bin/tsc -p tsconfig.json && node build.mjs

FROM node:24-bookworm-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8788 DATA_DIR=/data NODE_ENV=production
RUN mkdir /data && chown node:node /data
COPY --from=build /app/mobile/dist ./dist
COPY LICENSE ./
USER node
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8788/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","dist/server.mjs"]
