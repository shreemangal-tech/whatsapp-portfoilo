FROM node:24-alpine AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/admin/package.json apps/admin/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile
COPY apps/admin apps/admin
COPY packages/contracts packages/contracts
COPY packages/ui packages/ui
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:3001
ARG NEXT_PUBLIC_APP_RELEASE=local-preview
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_APP_RELEASE=$NEXT_PUBLIC_APP_RELEASE
RUN pnpm --filter @clinic/admin... build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app
RUN addgroup --system clinic && adduser --system --ingroup clinic clinic
COPY --from=build --chown=clinic:clinic /workspace/apps/admin/.next/standalone ./
COPY --from=build --chown=clinic:clinic /workspace/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build --chown=clinic:clinic /workspace/apps/admin/public ./apps/admin/public
WORKDIR /app/apps/admin
USER clinic
EXPOSE 3000
CMD ["node", "server.js"]
