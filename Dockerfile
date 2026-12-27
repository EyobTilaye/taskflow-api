# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci

FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /usr/src/app
COPY --from=deps /usr/src/app/node_modules ./node_modules
COPY . .
RUN npx prisma generate && npm run build

FROM node:22-alpine AS runtime
RUN apk add --no-cache openssl
WORKDIR /usr/src/app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# Prisma Client is generated into node_modules/.prisma during the build stage;
# @prisma/client and its runtime dependencies come from the production install.
COPY --from=build /usr/src/app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /usr/src/app/dist ./dist

# Run as the unprivileged built-in node user.
USER node

# `PORT` defaults to 3000 in code and the image exposes that port. Set
# `PORT` to match when running the container (`.env.example` uses 4000 for
# host-run development).
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health/live').then((res) => process.exit(res.ok ? 0 : 1)).catch(() => process.exit(1))"

# Run migrations separately (`npx prisma migrate deploy` from a release job);
# never in the container command.
CMD ["node", "dist/server.js"]
