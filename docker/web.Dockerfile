FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
RUN corepack enable
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter @openhockey/web...
# Die Rewrites (/api/* -> API) werden beim Build festgelegt, nicht erst beim Start. Im Compose-Netz heißt die API "api".
ARG API_URL=http://api:3001
ENV API_URL=$API_URL
RUN pnpm --filter @openhockey/web build
COPY LICENSE ./
COPY scripts/third-party-licenses.mjs ./scripts/
RUN node scripts/third-party-licenses.mjs "@openhockey/web..." THIRD_PARTY_LICENSES.txt

FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
ENV NODE_ENV=production
# Next.js (standalone) bindet an $HOSTNAME; Docker setzt dort die Container-ID. So ist der Server auch über 127.0.0.1 erreichbar (Health-Check).
ENV HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
# Lizenz von OpenHockey und die Lizenztexte der mitgelieferten Bibliotheken (MIT, BSD, Apache verlangen das).
COPY --from=build /app/LICENSE /app/THIRD_PARTY_LICENSES.txt ./
# Wie die API ohne root. Next.js legt zur Laufzeit nur unter .next/cache etwas ab.
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
