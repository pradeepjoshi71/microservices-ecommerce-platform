FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/notification-service/package.json services/notification-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY services/notification-service services/notification-service

RUN chown -R node:node /app

USER node

EXPOSE 4007

CMD ["npm", "run", "start", "--workspace", "services/notification-service"]
