FROM node:22-slim
RUN corepack enable
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json VERSION ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @openhockey/api...
WORKDIR /app/apps/api
RUN chown -R node:node /app
USER node
EXPOSE 3001
CMD ["./node_modules/.bin/tsx", "src/main.ts"]
