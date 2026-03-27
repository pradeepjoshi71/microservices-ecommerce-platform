FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY frontend/package.json frontend/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY frontend frontend

WORKDIR /app/frontend
RUN npm run build

WORKDIR /app
RUN chown -R node:node /app

USER node

EXPOSE 3000

CMD ["npm", "run", "start", "--workspace", "frontend"]
