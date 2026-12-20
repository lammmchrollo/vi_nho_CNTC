FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY index.html style.css api.js app.js icons.js model.js planning.js finance.js voice.js ./
COPY agent.js assistant.js auth-service.js casso.js mailer.js server.js ./
ENV NODE_ENV=production HOST=0.0.0.0 VN_DB_PATH=/data/vinho.sqlite TZ=Asia/Ho_Chi_Minh
CMD ["node", "server.js"]
