FROM node:22-slim
# pnpm gehört fest ins Image (Version aus "packageManager"), an einen Ort, den auch der Nutzer "node" lesen kann. Sonst lädt
# Corepack es bei jedem `pnpm`-Aufruf (migrate, club:create, seed) aus dem Netz und fragt im Terminal nach (QA M8, ISSUE-001).
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json VERSION ./
RUN corepack install
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @openhockey/api...
# Lizenz von OpenHockey und die Lizenztexte aller mitgelieferten Bibliotheken liegen im Image (MIT, BSD, Apache verlangen das).
COPY LICENSE ./
COPY scripts/third-party-licenses.mjs ./scripts/
RUN node scripts/third-party-licenses.mjs "@openhockey/api..." THIRD_PARTY_LICENSES.txt
WORKDIR /app/apps/api
RUN chown -R node:node /app
# Commit-Kurzhash für die Fußzeile (Entwicklungshilfe). .git liegt nicht im Build-Kontext, daher als Build-Argument.
# Erst hier, damit ein neuer Commit die Schichten mit den Abhängigkeiten nicht ungültig macht.
ARG GIT_COMMIT=
ENV GIT_COMMIT=$GIT_COMMIT
# Ab hier nie mehr nachladen: fehlt pnpm, bricht der Aufruf mit klarer Meldung ab statt zu fragen oder still zu laden.
ENV COREPACK_ENABLE_NETWORK=0
USER node
EXPOSE 3001
CMD ["./node_modules/.bin/tsx", "src/main.ts"]
