FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_NODE_KYIV
ARG NEXT_PUBLIC_NODE_DNIPRO
ARG NEXT_PUBLIC_NODE_LVIV
ARG NEXT_PUBLIC_NODE_ODESA
ARG NEXT_PUBLIC_UMAMI_WEBSITE_ID
ARG NEXT_PUBLIC_UMAMI_DOMAINS
RUN npm run build

FROM node:24-bookworm-slim AS analytics
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv ca-certificates && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/stats && /opt/stats/bin/pip install --no-cache-dir "duckdb>=1.2,<3" "shapely>=2.0,<3" "numpy>=1.26,<3" "pypdf>=5,<8"
ENV ANALYTICS_PYTHON=/opt/stats/bin/python
WORKDIR /app
RUN mkdir /backups && chown node:node /backups
ENV BACKUP_DIR=/backups
COPY --chown=node:node services/backup.mjs ./services/
COPY --chown=node:node services/analytics ./services/analytics
COPY --chown=node:node public/analytics ./public/analytics
USER node
CMD ["node","services/analytics/worker.mjs"]

FROM node:24-bookworm-slim AS intel
WORKDIR /app
RUN mkdir /intel /blocklists /keys && chown node:node /intel /blocklists /keys
COPY --chown=node:node package.json ./
COPY --from=build --chown=node:node /app/node_modules/ipaddr.js ./node_modules/ipaddr.js
COPY --chown=node:node services/intel ./services/intel
ENV INTEL_DIR=/intel NODE_ENV=production
USER node
CMD ["node","services/intel/sync.mjs"]

FROM build AS probe
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping traceroute && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
USER node

FROM build AS production
RUN npm prune --omit=dev --ignore-scripts && rm -rf .next/cache

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 BIND_HOST=0.0.0.0 NET_SCOPE_MODE=public ANALYTICS_UPDATE=0
COPY --from=production --chown=node:node /app/node_modules ./node_modules
COPY --from=production --chown=node:node /app/.next ./.next
COPY --chown=node:node public ./public
COPY --chown=node:node services/capabilities.mjs services/metrics.mjs services/info.mjs services/runtime.mjs services/dns-observer.mjs services/asn-pages.mjs services/blocklists-page.mjs ./services/
COPY --chown=node:node services/intel/data.mjs ./services/intel/
COPY --chown=node:node package.json server.mjs ./
# Same owner as in the intel image: whichever container creates the shared volume first, intel-sync can write to it.
RUN mkdir /intel /blocklists && chown node:node /intel /blocklists
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]


