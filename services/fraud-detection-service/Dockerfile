FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY packages ./packages
COPY services/fraud-detection-service ./services/fraud-detection-service

RUN npm ci --workspace=services/fraud-detection-service

EXPOSE 3033

CMD ["npm", "start", "--workspace=services/fraud-detection-service"]
