FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
# Non-root, no shell tooling needed at runtime.
USER node
ENV NODE_ENV=production PORT=5050
EXPOSE 5050
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:5050/health || exit 1
CMD ["node", "src/server.js"]
