FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS api
# pnpm gehört fest ins Image (Version aus "packageManager"), an einen Ort, den auch der Nutzer "node" lesen kann. Sonst lädt
# Corepack es bei jedem `pnpm`-Aufruf (migrate, club:create, seed) aus dem Netz und fragt im Terminal nach (QA M8, ISSUE-001).
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable
WORKDIR /app
COPY --chown=node:node pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json VERSION ./
RUN corepack install
COPY --chown=node:node packages ./packages
COPY --chown=node:node apps/api ./apps/api
# Besitzer in derselben Schicht setzen: ein eigenes "RUN chown -R" legt alle Abhängigkeiten ein zweites Mal ins Image (rund 1 GB).
RUN pnpm install --frozen-lockfile --filter @openhockey/api... && chown -R node:node /app
# Lizenz von OpenHockey und die Lizenztexte aller mitgelieferten Bibliotheken liegen im Image (MIT, BSD, Apache verlangen das).
COPY --chown=node:node LICENSE ./
COPY --chown=node:node scripts/third-party-licenses.mjs ./scripts/
RUN node scripts/third-party-licenses.mjs "@openhockey/api..." THIRD_PARTY_LICENSES.txt && chown node:node THIRD_PARTY_LICENSES.txt
WORKDIR /app/apps/api
# v0.9.0 Teil K: Ort des Video-Volumes; Docker übernimmt beim ersten Anlegen Besitzer und Rechte von hier.
RUN mkdir -p /data/videos && chown node:node /data/videos && chmod 700 /data/videos
# Commit-Kurzhash für die Fußzeile (Entwicklungshilfe). .git liegt nicht im Build-Kontext, daher als Build-Argument.
# Erst hier, damit ein neuer Commit die Schichten mit den Abhängigkeiten nicht ungültig macht.
ARG GIT_COMMIT=
ENV GIT_COMMIT=$GIT_COMMIT
# Ab hier nie mehr nachladen: fehlt pnpm, bricht der Aufruf mit klarer Meldung ab statt zu fragen oder still zu laden.
ENV COREPACK_ENABLE_NETWORK=0
USER node
EXPOSE 3001
CMD ["./node_modules/.bin/tsx", "src/main.ts"]

# v0.9.0 Teil K: Video-Dienst = gleiches Image plus FFmpeg (Debian-Paket, als eigenes Programm aufgerufen, nicht gelinkt).
# Bauen und starten nur mit `docker compose --profile video up -d` (siehe docs/Betrieb.md).
FROM api AS video-worker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
USER node
CMD ["./node_modules/.bin/tsx", "src/video-worker-main.ts"]
