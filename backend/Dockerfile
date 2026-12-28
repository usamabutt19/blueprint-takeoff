# The PDF worker. Built from the repo root (see docker-compose.yml) because it also needs shared/.
FROM node:24-slim

# poppler-utils = pdfinfo (count pages) and pdftoppm (render a page to PNG)
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies before copying the code, so Docker can reuse this step when only code changes.
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --omit=dev

COPY shared shared
COPY backend backend

WORKDIR /app/backend
# tsx runs the TypeScript directly, so there is no build step.
CMD ["node", "--import", "tsx", "src/worker.ts"]
