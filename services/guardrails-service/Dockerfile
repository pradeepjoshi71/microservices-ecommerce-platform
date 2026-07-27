FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY packages ./packages
COPY services/guardrails-service ./services/guardrails-service

RUN npm ci --workspace=services/guardrails-service

EXPOSE 3029

CMD ["npm", "start", "--workspace=services/guardrails-service"]
