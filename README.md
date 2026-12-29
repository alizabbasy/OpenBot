# RastaBOT containerized demo (frontend + backend, two containers)

Pattern requested by owner (2026-12-29): build artifacts OUTSIDE containers, ship
artifacts into images, backend supervised by pm2, frontend served by nginx:alpine,
each on its own port, containers talk over a Docker network.

## Layout
- `backend/src/server.js` — backend source (node:http, no deps)
- `backend/build.mjs` — host-side build → `backend/dist/` artifact
- `backend/ecosystem.config.cjs` — pm2 process definition
- `frontend/` — React (Vite) app; `npm run build` → `frontend/dist/`
- `nginx.conf` — hardened SPA + `/api` proxy config
- `Dockerfile.backend` — `node:24-alpine` + `pm2` (global), runs `pm2-runtime`
- `Dockerfile.frontend` — `nginx:alpine` (1.31.11), serves `frontend/dist`
- `docker-compose.yml` — bridge network `appnet`, ports 8080 (front) / 4000 (back)

## Rebuild & run
```bash
cd backend && node build.mjs            # backend artifact
cd ../frontend && npm install && npm run build   # frontend dist
cd .. && docker compose up -d --build
```

## Verified (2026-12-29)
- `http://localhost:8080/` → 200 (React app HTML from nginx)
- `http://localhost:8080/api/health` → 200 JSON via nginx → backend container
- `http://localhost:4000/api/health` → 200 JSON (backend direct, own port)
- SPA fallback: unknown route → 200 index.html
- `docker exec rastabot-backend pm2 list` → rastabot-demo-api online
- Both containers healthy; nginx/1.31.11

## Notes
- nginx:alpine is the latest stable Alpine nginx (1.31.11 at build time).
  A CVE scan (trivy / docker scout) was not run; can add on request.
- Backend here is a demo API because the real OpenBot backend is a Cloudflare
  Workers app (not a pm2-style long-running Node process); the container pattern
  is the one requested and is ready for a Node/Next backend swap.