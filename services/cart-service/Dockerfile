FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/cart-service/package.json services/cart-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY services/cart-service services/cart-service

RUN chown -R node:node /app

USER node

EXPOSE 4003

CMD ["npm", "run", "start", "--workspace", "services/cart-service"]
