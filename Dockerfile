# The Mesh hub: one Node process on SQLite. It also serves the landing page, the installer and the client files
# the installer downloads, so everything it needs is in the image. Keep data on a volume mounted at /data.
FROM node:24-alpine
WORKDIR /app
COPY package.json *.mjs ./
COPY skill/SKILL.md skill/
COPY site/ site/
COPY blog/ blog/
ENV HUB_DB=/data/mesh-hub.db NODE_ENV=production
RUN mkdir -p /data && rm -f demo.mjs
EXPOSE 8790
CMD ["node", "hub.mjs"]
