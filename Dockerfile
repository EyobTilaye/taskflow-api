FROM node:22-alpine

# Prisma's client still needs OpenSSL at runtime on Alpine.
RUN apk add --no-cache openssl

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npx prisma generate && npm run build

# `PORT` defaults to 3000 in code and the image exposes that port. Set
# `PORT` to match when running the container (`.env.example` uses 4000 for
# host-run development).
EXPOSE 3000

CMD ["node", "dist/server.js"]
