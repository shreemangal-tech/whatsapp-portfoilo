FROM node:24-alpine AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/security/package.json packages/security/package.json
COPY packages/scheduling/package.json packages/scheduling/package.json
COPY packages/whatsapp/package.json packages/whatsapp/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile
COPY apps/api apps/api
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/database packages/database
COPY packages/security packages/security
COPY packages/scheduling packages/scheduling
COPY packages/whatsapp packages/whatsapp
COPY packages/ui packages/ui
RUN pnpm --filter @clinic/api... build
RUN pnpm --filter @clinic/api --prod deploy --legacy /prod/api

FROM build AS migration
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV COREPACK_HOME=/home/clinic/.cache/node/corepack
WORKDIR /workspace
RUN pnpm install --frozen-lockfile \
  && addgroup --system clinic \
  && adduser --system --ingroup clinic clinic \
  && mkdir -p "$COREPACK_HOME" \
  && corepack install --global "$(node --print "require('./package.json').packageManager")" \
  && chown -R clinic:clinic /home/clinic /workspace
ENV NODE_ENV=production
USER clinic
CMD ["pnpm", "db:deploy"]

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup --system clinic && adduser --system --ingroup clinic clinic
COPY --from=build --chown=clinic:clinic /prod/api /app
USER clinic
EXPOSE 3001
CMD ["node", "dist/main.js"]
