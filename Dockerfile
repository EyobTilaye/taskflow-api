FROM node:22-alpine

# Prisma's client still needs OpenSSL at runtime on Alpine.
RUN apk add --no-cache openssl

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npx prisma generate && npm run build

EXPOSE 3000

CMD ["node", "dist/server.js"]
