FROM node:22-alpine
# Docker CLI is required for RUNNER_EXECUTION=docker: the control service
# spawns each run as an ephemeral --network none container via the daemon
# socket (runner/src/dockerExec.js). Without the CLI binary in this image,
# docker mode cannot execute, sweep orphans, or report healthy.
RUN apk add --no-cache docker-cli \
  && addgroup -S -g 10001 runner && adduser -S -u 10001 -G runner runner
WORKDIR /app
COPY package.json ./
COPY src ./src
# Non-root (matches compose/script --user 10001:10001). HOME/DOCKER_CONFIG
# point at tmpfs /tmp so the CLI never needs a writable rootfs or home.
USER 10001:10001
ENV NODE_ENV=production PORT=5050 HOME=/tmp DOCKER_CONFIG=/tmp/.docker
EXPOSE 5050
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:5050/health || exit 1
CMD ["node", "src/server.js"]
