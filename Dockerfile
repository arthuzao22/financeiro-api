# Imagem da API e do worker (o mesmo build; muda só o comando). Modelo do ZGo, em Node 22.
# Alvos:
#   ferramentas: dependências completas (Prisma CLI, tsx) para migrations, papéis e seed
#   runtime:     só dependências de produção e o dist compilado
# O Render usa runtime node (render.yaml), não esta imagem; o CI só confere que ela constrói.

FROM node:22-slim AS ferramentas
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# postinstall roda `prisma generate` (cliente em src/infra/db/generated)
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json .npmrc ./
# Sem scripts: o postinstall precisa do Prisma CLI (dev); o cliente gerado já vem compilado no dist
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=ferramentas /app/dist ./dist
USER node
EXPOSE 3333
# O worker usa a mesma imagem e não escuta porta: rode-o com --no-healthcheck (ou desligue no compose).
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3333)+'/api/v1/saude').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/server.js"]
