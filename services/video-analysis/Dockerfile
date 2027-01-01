# #55: eigener Dienst, unabhängig vom Rest von OpenHockey (docs/Video-Analyse.md). Nur Prozessor; für eine Grafikkarte siehe dort.
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
COPY package.json package-lock.json ./
# Ohne Installationsskript: es lädt nur die Bibliotheken für Grafikkarten nach.
RUN npm ci --ignore-scripts --no-audit --no-fund && rm -rf node_modules/onnxruntime-node/bin/napi-v6/darwin node_modules/onnxruntime-node/bin/napi-v6/win32
COPY detect.mjs server.mjs ./
# YOLOX-s (Megvii, Apache-2.0), Prüfsumme fest. Trainiert mit COCO, erkennt Personen, keinen Puck.
ADD --checksum=sha256:c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063 --chown=node:node https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx ./model.onnx
ADD https://raw.githubusercontent.com/Megvii-BaseDetection/YOLOX/0.1.1rc0/LICENSE ./LICENSE-YOLOX
ENV HOST=0.0.0.0 PORT=8095
USER node
EXPOSE 8095
CMD ["node", "server.mjs"]
