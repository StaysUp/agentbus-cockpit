# AgentBus Cockpit Docker Documentation

This folder contains the Docker containerization files for **AgentBus Cockpit**.

## Overview

AgentBus Cockpit provides two container modes:
- **Production (`prod`)**: Multi-stage build (`node:22-alpine` builder -> `nginx:1.27-alpine` runtime) serving compiled static SPA assets with custom SPA routing fallback (`nginx.conf`), gzip compression, and security headers.
- **Development (`dev`)**: Node 22 environment running Vite dev server (`npm run dev -- --host 0.0.0.0`) with Hot Module Replacement (HMR).

> **Prerequisite**: Running Docker Compose in this repository builds the backend from `../agentbus`. Ensure that the `agentbus` repository is checked out alongside `agentbus-cockpit` (`../agentbus`).

> **Security & Isolation Note**: All published container ports are bound strictly to `127.0.0.1` (loopback) to prevent exposing frontend or backend endpoints to external networks. Development and production environments use distinct data volumes (`agentbus-dev-data` and `agentbus-prod-data`) to prevent development runs from modifying production-mode state.

---

## Development Mode & Hot Reloading

When running in development mode, the local repository root is mounted into the container (`.:/app`).

### Instant Hot Module Replacement (HMR) — Zero Rebuilds
- **Live Code Updates**: Any changes made to React components, TypeScript files, styles, or assets on your host machine trigger Vite's Hot Module Replacement (HMR) in real time in your browser.
- **Zero Image Rebuilds**: You do **not** need to rebuild the container image when editing code during development.
- **Instant Test Runs**: Running `npm test` executes Vitest against your live mounted source code instantly.

---

## Dual Container Setup (AgentBus + Cockpit)

The Docker Compose configuration in this repository allows running both `agentbus` (API backend) and `agentbus-cockpit` (UI frontend) together seamlessly.

### 1. Running Both Apps in Development Mode
```sh
# Start both applications with hot reloading
docker compose -f docker-compose.dev.yml up -d

# View logs
docker compose -f docker-compose.dev.yml logs -f

# Retrieve AgentBus authentication token from development backend
docker exec agentbus-dev cat /data/token

# Access Cockpit at http://localhost:5173
```

### 2. Running Both Apps in Production Mode
```sh
# Start production containers
docker compose up -d

# View logs
docker compose logs -f

# Retrieve AgentBus authentication token from production backend
docker exec agentbus cat /data/token

# Access Cockpit at http://localhost:5173
```

---

## Standalone Cockpit Commands

### Development Container
```sh
# Build dev image (once)
docker build -f docker/Dockerfile --target dev -t agentbus-cockpit:dev .

# Run with live source mount bound to loopback (preserving container node_modules)
docker run -it --rm -p 127.0.0.1:5173:5173 -v $(pwd):/app -v /app/node_modules agentbus-cockpit:dev
```

### Production Container
```sh
# Build production image
docker build -f docker/Dockerfile -t agentbus-cockpit:latest .

# Run production container bound to loopback
docker run -d --name agentbus-cockpit -p 127.0.0.1:5173:80 agentbus-cockpit:latest
```

---

## Running Tests in Docker

Run the Vitest test suite inside the development environment:

```sh
# Via Docker Compose dev file
docker compose -f docker-compose.dev.yml run --rm agentbus-cockpit npm test

# Via Standalone Docker dev container (preserving node_modules)
docker run --rm -v $(pwd):/app -v /app/node_modules -w /app agentbus-cockpit:dev npm test
```
