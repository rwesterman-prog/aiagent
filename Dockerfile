FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public
COPY docs ./docs
COPY package.json README.md ./

RUN addgroup -S app && adduser -S app -G app
USER app

EXPOSE 5174

CMD ["npm", "start"]
