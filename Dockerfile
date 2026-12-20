FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.js ./
COPY src/ ./src/
ENV NODE_ENV=production HOST=0.0.0.0 VN_DB_PATH=/data/vinho.sqlite TZ=Asia/Ho_Chi_Minh
CMD ["node", "server.js"]
