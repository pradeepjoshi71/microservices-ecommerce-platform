FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY packages ./packages
COPY services/prompt-management-service ./services/prompt-management-service

RUN npm ci --workspace=services/prompt-management-service

EXPOSE 3028

CMD ["npm", "start", "--workspace=services/prompt-management-service"]
