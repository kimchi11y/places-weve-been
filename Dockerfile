# The site for your own server (compose.yaml runs it behind Tailscale), or, when backend.json says
# "firebase", the Firebase site for Cloud Run. Nothing secret goes in: Firebase uses the credentials
# of the service account the container runs as.
#   docker build -t places-weve-been .                                 (backend.json in the folder, if any)
#   docker build --build-arg BACKEND_RECORD='{"backend":"firebase",...}' -t places-weve-been .
FROM node:26-trixie-slim AS packages
WORKDIR /app
COPY package.json package-lock.json ./

FROM packages AS build
RUN npm ci
COPY . .
# The same public record `npm run setup` writes to backend.json (it overrides the file, if there is one)
ARG BACKEND_RECORD=""
RUN if [ -n "$BACKEND_RECORD" ]; then printf '%s' "$BACKEND_RECORD" > backend.json; fi
RUN npm run build:node
# Whether the built site uses firebase-admin on the server, so only the Firebase image carries it
RUN if grep -rlq 'firebase-admin' dist-node/server; then touch .uses-firebase-admin; fi

# Only what runs the site: no build tools, nothing for Cloudflare, nothing that's already in dist-node
FROM packages AS runtime-packages
COPY --from=build /app/.uses-firebase-admin* ./
# firebase (the browser SDK) is bundled into the pages; firebase-admin stays only for a Firebase site
RUN npm ci --omit=dev \
  && npm uninstall --no-save --omit=dev @astrojs/cloudflare heic-to exifr world-atlas @astrojs/react i18n-iso-countries firebase $([ -e .uses-firebase-admin ] || echo firebase-admin)

FROM node:26-trixie-slim
WORKDIR /app
ENV NODE_ENV=production ASTRO_TELEMETRY_DISABLED=1 DATA_DIR=/data HOST=127.0.0.1 PORT=4321
COPY --from=runtime-packages /app/node_modules ./node_modules
COPY --from=build /app/dist-node ./dist-node
COPY package.json ./
COPY migrations ./migrations
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
# Any answer means it's up: without signing in, the right answer is 403 (or 503 before it's set up).
# On Cloud Run set HOST=0.0.0.0 (it ignores this check, and reaches the site from outside)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD ["node", "-e", "fetch(`http://${process.env.HOST}:${process.env.PORT}/`).then((r) => process.exit([200, 403, 503].includes(r.status) ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist-node/server/entry.mjs"]
