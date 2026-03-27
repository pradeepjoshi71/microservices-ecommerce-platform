FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/payment-service/package.json services/payment-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY services/payment-service services/payment-service

RUN chown -R node:node /app

USER node

EXPOSE 4006

CMD ["npm", "run", "start", "--workspace", "services/payment-service"]
