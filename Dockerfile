FROM node:24-alpine
WORKDIR /app
COPY hub.mjs package.json ./
ENV HUB_DB=/data/mesh-hub.db
RUN mkdir -p /data
EXPOSE 8790
CMD ["node", "hub.mjs"]
