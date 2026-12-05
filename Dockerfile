FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY public ./public
COPY docs ./docs
COPY server ./server
COPY scripts ./scripts
COPY README.md LICENSE server-config.example.json \
  启动拾光服务.cmd 一键部署拾光服务.cmd 配置MySQL.cmd 初始化数据库.cmd ./
RUN npm run build && npm run pack:server \
  && mv "release/$(node -p 'require("./package.json").version')/server" /opt/server

FROM node:22-bookworm-slim AS runtime
LABEL org.opencontainers.image.title="拾光待办" \
  org.opencontainers.image.version="0.3.0" \
  org.opencontainers.image.licenses="Apache-2.0" \
  org.opencontainers.image.source="https://github.com/Zhoujionghan123/shiguang-todo"
ENV NODE_ENV=production PORT=3001
WORKDIR /app
COPY --from=build --chown=node:node /opt/server ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e 'fetch("http://127.0.0.1:3001/api/health",{signal:AbortSignal.timeout(3000)}).then(async r=>{const h=await r.json();if(!r.ok||h.ok!==true||h.service!=="shiguang-todo"||h.apiVersion!==1)process.exit(1)}).catch(()=>process.exit(1))'
CMD ["node", "server/index.js", "--container"]
