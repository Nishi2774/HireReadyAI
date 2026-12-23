FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# CSP fail-closed build contract:
# - BUILD_ENV defaults to production and has NO default VITE_API_URL.
#   A production build must pass an explicit https VITE_API_URL, e.g.
#     docker build --build-arg VITE_API_URL=https://api.example.com/api ./client
#   Missing, http, or localhost API URLs FAIL the build (no localhost
#   origin can be stamped into a production CSP by forgetting the arg).
# - Localhost is allowed only in an explicitly selected development build:
#     docker build --build-arg BUILD_ENV=development \
#       --build-arg VITE_API_URL=http://localhost:5000/api ./client
#   (docker-compose.yml selects this explicitly for local dev.)
ARG BUILD_ENV=production
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
RUN if [ "$BUILD_ENV" = "development" ]; then \
      if [ -z "$VITE_API_URL" ]; then \
        echo "ERROR: development build requires an explicit VITE_API_URL (e.g. http://localhost:5000/api)" >&2; exit 1; \
      fi; \
      node scripts/apply-csp.cjs --allow-localhost; \
    elif [ "$BUILD_ENV" = "production" ]; then \
      if [ -z "$VITE_API_URL" ]; then \
        echo "ERROR: production build requires an explicit https VITE_API_URL build arg (no default; refusing to stamp a localhost CSP)" >&2; exit 1; \
      fi; \
      node scripts/apply-csp.cjs && node scripts/check-csp.cjs --strict; \
    else \
      echo "ERROR: BUILD_ENV must be 'production' or 'development', got: $BUILD_ENV" >&2; exit 1; \
    fi
RUN npm run build
FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
