FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY packages ./packages
COPY services/ai-eval-service ./services/ai-eval-service

RUN npm ci --workspace=services/ai-eval-service

EXPOSE 3032

CMD ["npm", "start", "--workspace=services/ai-eval-service"]
