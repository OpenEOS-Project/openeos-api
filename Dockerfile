# syntax=docker/dockerfile:1

# ============================================
# Stage 1: Dependencies
# ============================================
FROM node:24-alpine AS deps

RUN corepack enable && corepack prepare pnpm@10.16.0 --activate

WORKDIR /app

# Copy package files
COPY package.json pnpm-lock.yaml ./

# Install all dependencies (including devDependencies for build)
RUN pnpm install --frozen-lockfile

# ============================================
# Stage 2: Builder
# ============================================
FROM node:24-alpine AS builder

RUN corepack enable && corepack prepare pnpm@10.16.0 --activate

WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build the application
RUN pnpm build

# ============================================
# Stage 3: Production dependencies
# ============================================
FROM node:24-alpine AS prod-deps

RUN corepack enable && corepack prepare pnpm@10.16.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml ./

# Install only production dependencies. The lockfile lists sharp's
# prebuilt libvips for glibc and musl; this image is alpine (musl), so the
# glibc copies (~19 MB) go.
RUN pnpm install --frozen-lockfile --prod \
    && rm -rf node_modules/.pnpm/@img+sharp-linux-* node_modules/.pnpm/@img+sharp-libvips-linux-*

# ============================================
# Stage 4: Runner (Production)
# ============================================
FROM node:24-alpine AS runner

# Security updates of the base image; npm, npx, corepack and yarn are not
# needed at runtime (the server runs with plain node).
# hadolint ignore=DL3017
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-v* /root/.npm /root/.cache

# Install dumb-init for proper signal handling + tzdata so we can pin TZ.
# poppler-utils (pdfinfo/pdftoppm, GPL, called as a separate process): the
# menu import turns PDFs into page images for AI providers without PDF
# input (AI_PROVIDER=openai, e.g. IONOS AI Model Hub). ~21 MB.
RUN apk add --no-cache dumb-init tzdata poppler-utils

# Default container timezone — all toLocaleString / Date.now formatting on
# the server will read 'Europe/Berlin' unless an env override is supplied.
ENV TZ=Europe/Berlin

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nestjs

WORKDIR /app

# Copy production dependencies
COPY --from=prod-deps --chown=nestjs:nodejs /app/node_modules ./node_modules

# Copy built application
COPY --from=builder --chown=nestjs:nodejs /app/dist ./dist
COPY --from=builder --chown=nestjs:nodejs /app/package.json ./
# License texts travel with the image (AGPL-3.0-or-later)
COPY --from=builder --chown=nestjs:nodejs /app/LICENSE /app/NOTICE ./
# Static assets (e.g. brand logo embedded into generated PDFs)
COPY --from=builder --chown=nestjs:nodejs /app/assets ./assets

# Upload-Verzeichnis (UPLOAD_DIR, Standard /app/uploads) gehoert dem
# Container-Nutzer. Achtung: ein Bind-Mount vom Host ueberstimmt das —
# dann muss das Host-Verzeichnis uid 1001 gehoeren (`chown -R 1001 <dir>`),
# sonst antworten Uploads mit 503 UPLOAD_DIR_NOT_WRITABLE (siehe README).
# Private Ablage (PRIVATE_STORAGE_DIR, Standard /app/private): Speisekarten-
# Importe, TSE-Exporte, DSFinV-K-Archiv. Nie oeffentlich ausgeliefert; als
# eigenes Volume einhaengen, sonst weicht die API auf <UPLOAD_DIR>/.private
# aus (README „Private Ablage“).
RUN mkdir -p /app/uploads /app/private \
 && chown nestjs:nodejs /app/uploads /app/private \
 && chmod 700 /app/private

# Set environment
ENV NODE_ENV=production
ENV PORT=3000

# Build version injected by CI (GitHub run number), exposed via /api/health
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION

# Switch to non-root user
USER nestjs

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3000/api/health || exit 1

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/src/main.js"]
