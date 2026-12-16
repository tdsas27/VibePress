# syntax=docker/dockerfile:1
# VibePress container image (Debian 12 "bookworm", Node.js 22, Nginx). Multi-architecture: linux/amd64 and linux/arm64.
#   docker build -t vibepress:0.27.0 .
#   docker buildx build --platform linux/amd64,linux/arm64 -t your/vibepress:0.27.0 .
# The image holds the program only. Everything that is yours lives in five volumes (see docker-compose.yml).
FROM node:22-bookworm-slim AS deps
WORKDIR /build
COPY app/package.json app/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends nginx tini rsync unzip curl ca-certificates openssl procps \
 && rm -rf /var/lib/apt/lists/* /etc/nginx/sites-enabled /etc/nginx/conf.d/* \
 && useradd --system --uid 10001 --user-group --groups adm --home-dir /var/lib/vibepress --create-home --shell /usr/sbin/nologin vibepress
ENV VIBEPRESS_DIR=/var/www/vibepress VP_CONTAINER=1 NODE_ENV=production
WORKDIR /var/www/vibepress
COPY app ./app
COPY templates ./templates
COPY nginx ./nginx
COPY config ./config
COPY VERSION CHANGELOG.md LICENSE.txt THIRD-PARTY-LICENSES.md ./
COPY --from=deps /build/node_modules ./app/node_modules
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/vp /usr/local/bin/vp
COPY docker/watch.sh /usr/local/bin/vp-watch
COPY docker/systemctl-shim.sh /usr/local/bin/vp-systemctl
RUN chmod 0755 /usr/local/bin/vp /usr/local/bin/vp-watch /usr/local/bin/vp-systemctl \
 && install -m 0755 -o root -g root nginx/apply-redirects.sh /usr/local/sbin/vibepress-apply-redirects \
 && mkdir -p state backups site app/data /var/log/nginx \
 && chown -R root:root app templates nginx config
VOLUME ["/var/www/vibepress/app/data", "/var/www/vibepress/site", "/var/www/vibepress/state", "/var/www/vibepress/backups", "/var/log/nginx"]
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=8s --start-period=60s --retries=3 CMD ["/usr/local/bin/vp", "healthcheck"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/vp"]
CMD ["run"]
