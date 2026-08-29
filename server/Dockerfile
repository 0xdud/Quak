# Build context must be the repo root, e.g.:
#   docker build -f server/Dockerfile -t bvb-server .
FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /repo

FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY server/package.json server/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile --filter server...

FROM base AS build
COPY --from=deps /repo /repo
COPY packages/shared packages/shared
COPY server server
RUN pnpm --filter @bvb/shared build && pnpm --filter server build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /repo/pnpm-workspace.yaml /repo/package.json /repo/pnpm-lock.yaml ./
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/shared ./packages/shared
COPY --from=build /repo/server/package.json ./server/package.json
COPY --from=build /repo/server/node_modules ./server/node_modules
COPY --from=build /repo/server/dist ./server/dist

EXPOSE 3000
CMD ["node", "server/dist/index.js"]
