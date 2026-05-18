# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

# Enable pnpm via corepack (ships with Node.js 20)
RUN corepack enable

# Install dependencies first (layer is cached unless lockfile changes)
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy source and compile
COPY . .
RUN pnpm build

# ── Stage 2: Production image ─────────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app

RUN corepack enable

ENV NODE_ENV=production

# Install production-only dependencies
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

# Copy compiled application from builder
COPY --from=builder /app/dist ./dist

# Run as non-root for container security
USER node

EXPOSE 3000

CMD ["node", "dist/main"]
