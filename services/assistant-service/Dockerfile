FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY packages ./packages
COPY services/assistant-service ./services/assistant-service

RUN npm ci --workspace=services/assistant-service

EXPOSE 3031

CMD ["npm", "start", "--workspace=services/assistant-service"]
