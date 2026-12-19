FROM node:22-trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl tar postgresql-common \
    && echo 'create_main_cluster = false' >> /etc/postgresql-common/createcluster.conf \
    && apt-get install -y --no-install-recommends postgresql-17 \
    && rm -rf /var/lib/apt/lists/*
ENV PATH="/usr/lib/postgresql/17/bin:${PATH}"
WORKDIR /app
COPY package.json package-lock.json ./
COPY db/package.json db/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY .npmrc ./
RUN npm ci --workspace itemize-db --workspace itemize-graphql-api --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
COPY db/src/db*.js db/src/
COPY db/src/utils/schemaContract.js db/src/utils/
COPY scripts/backup/job.js scripts/backup/postgres.js scripts/backup/
USER node
ENTRYPOINT ["timeout", "--kill-after=30s", "1h", "node", "/app/scripts/backup/job.js"]
