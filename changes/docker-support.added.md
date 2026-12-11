- **Docker and Docker Compose support** added for containerized development, production, and dual-app orchestration.

### Summary
Provides multi-stage Docker builds (`docker/Dockerfile` and `docker/Dockerfile.dev`), Nginx SPA configuration (`docker/nginx.conf`), dual-application Docker Compose (`docker-compose.yml` and `docker-compose.dev.yml`), Vite Hot Module Replacement (HMR) in dev mode, and updated documentation (`docker/README.md`).

### Verification
```sh
# 1. Run Vitest suite inside dev container
docker compose -f docker-compose.dev.yml run --rm agentbus-cockpit npm test

# 2. Test dual-app development setup (AgentBus + Cockpit)
docker compose -f docker-compose.dev.yml up -d
docker compose down

# 3. Test dual-app production setup
docker compose up -d
docker exec agentbus cat /data/token
docker compose down
```
