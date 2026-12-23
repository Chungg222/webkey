FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/data

COPY package*.json ./
RUN npm install --omit=dev

COPY server.js getkey.js ./
COPY public/ ./public/

# Persistent data folder for keys.json (use this as "Data folder" on Altare Docker Apps)
VOLUME ["/data"]

EXPOSE 3000

CMD ["node", "server.js"]
