# Multi-stage Dockerfile for AgentBus Cockpit

# ------------------------------------------------------------------------------
# 1. Builder stage
# ------------------------------------------------------------------------------
FROM node:22-alpine AS builder

WORKDIR /app

# Copy dependency specifications
COPY package.json package-lock.json ./

# Install dependencies deterministically
RUN npm ci

# Copy source code
COPY . .

# Build production SPA assets
RUN npm run build

# ------------------------------------------------------------------------------
# 2. Development stage
# ------------------------------------------------------------------------------
FROM node:22-alpine AS dev

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

EXPOSE 5173

USER node

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# ------------------------------------------------------------------------------
# 3. Production stage (Default target)
# ------------------------------------------------------------------------------
FROM nginx:1.27-alpine AS prod

RUN apk add --no-cache wget

# Copy custom nginx SPA configuration from docker/ folder
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

# Copy static assets from builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:80/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
