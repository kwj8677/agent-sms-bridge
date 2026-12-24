FROM node:22-alpine
WORKDIR /app
COPY *.mjs ./
RUN mkdir /data && chown node:node /data
USER node
ENV SMS_HOST=0.0.0.0 SMS_STATE_DIR=/data
EXPOSE 8080
CMD ["node", "server.mjs"]
