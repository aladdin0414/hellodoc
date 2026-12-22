# HelloDoc

[![License: MIT](https://img.shields.io/github/license/aladdin0414/hellodoc)](LICENSE)
[![GitHub Release](https://img.shields.io/github/v/release/aladdin0414/hellodoc)](https://github.com/aladdin0414/hellodoc/releases)
[![Docker Hub](https://img.shields.io/docker/pulls/aladdin0414/hellodoc)](https://hub.docker.com/r/aladdin0414/hellodoc)

English | [简体中文](README_ZH.md)

**A self-hosted team knowledge base with native MCP (Model Context Protocol) support.**

Organize notes and team documentation in one place, and give **Claude, Cursor, Codex**, or any compatible MCP client permission-controlled access to search, read, summarize, and write back to your knowledge base.

[Quick Start (Docker)](#quick-start-with-docker) · [Connect MCP Client](#connect-an-mcp-client) · [MCP Guide](docs/mcp-guide.md) · [Releases](https://github.com/aladdin0414/hellodoc/releases)

<!-- TODO: Replace or add a 30s demo GIF here showing MCP + HelloDoc in action -->
![HelloDoc knowledge base home showing separate spaces for engineering, teams, product design, and personal notes](docs/images/knowledge-bases-en.jpg)

---

## Why HelloDoc?

Most self-hosted wikis weren't built for AI tool workflows, while local Markdown folders lack team permissions, asset hosting, and multi-device access. HelloDoc bridges both:

- **Native Streamable HTTP MCP:** Generate a scoped access token in the UI and connect AI clients directly over HTTPS—no local folder syncing required. Every MCP read/write strictly respects the user's account permissions.
- **Rich Editor Without Lock-in:** Write with rich text or Markdown, including **Mermaid diagrams, KaTeX math, GFM callouts, collapsible `<details>` blocks, tables, and code blocks**. Export any folder as a self-contained **ZIP archive** with standard Markdown and local image assets.
- **Built-in AI Assistant (BYO Model):** Configure your own OpenAI-compatible provider for in-editor assistance while keeping your data on your own server.
- **Self-Hosted Everywhere:** Run with Docker and PostgreSQL; access via Web, Mobile Web (`/m`), or the Electron desktop client (English & Chinese UI).

![HelloDoc rich-text editor showing the document tree, formatting toolbar, and a sample team document](docs/images/editor-en.jpg)

> **Note on AI & Privacy:** HelloDoc runs on your own machine or server. Its built-in AI assistant requires an external or local OpenAI-compatible model endpoint configured by you—self-hosting HelloDoc does not by itself run an LLM locally.

---

## Quick Start with Docker

Docker and Docker Compose are required. This starts HelloDoc and PostgreSQL:

```bash
mkdir hellodoc && cd hellodoc
curl -O https://raw.githubusercontent.com/aladdin0414/hellodoc/main/deploy/docker-compose.hub.yml
```

Create a `.env` file in the same directory:

```dotenv
DB_USERNAME=postgres
DB_PASSWORD=replace_with_a_strong_database_password
JWT_SECRET=replace_with_a_random_secret_of_at_least_64_bytes
ADMIN_PASSWORD=replace_with_a_strong_admin_password
SERVER_PORT=8080
```

> Tip: Generate a random JWT secret with `openssl rand -hex 64`.

Start the stack:

```bash
docker compose -f docker-compose.hub.yml up -d
```

Open `http://localhost:8080` and sign in with username `admin` and your configured `ADMIN_PASSWORD`.

- Inspect status/logs: `docker compose -f docker-compose.hub.yml ps` and `docker compose -f docker-compose.hub.yml logs -f`
- Select a specific version by setting `DOCKER_IMAGE` in `.env` (default: `aladdin0414/hellodoc:latest`)
- PostgreSQL data is stored in `./postgres-data` (back up database and data directories before upgrading)

<details>
<summary>Alternative: Deploy directly with <code>docker run</code> (without Compose)</summary>

Run these commands in a new directory to keep configuration and data together:

```bash
mkdir hellodoc && cd hellodoc
mkdir -p postgres-data data logs
cat > .env <<EOF
DB_USERNAME=postgres
DB_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 64)
ADMIN_PASSWORD=$(openssl rand -hex 16)
EOF
chmod 600 .env
```

Create a dedicated network and start PostgreSQL:

```bash
docker network create hellodoc-net
docker run -d --name hellodoc-db --restart unless-stopped \
  --network hellodoc-net --network-alias hellodoc-db \
  --env-file .env -e POSTGRES_DB=hellodoc \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD="$(grep '^DB_PASSWORD=' .env | cut -d= -f2-)" \
  -v "$(pwd)/postgres-data:/var/lib/postgresql/data" postgres:15-alpine
```

Wait until PostgreSQL is ready:

```bash
docker exec hellodoc-db pg_isready -U postgres -d hellodoc
```

Start HelloDoc:

```bash
docker run -d --name hellodoc --restart unless-stopped \
  --network hellodoc-net --env-file .env \
  -e DB_URL=jdbc:postgresql://hellodoc-db:5432/hellodoc \
  -e FILE_UPLOAD_DIR=/app/data \
  -p 8080:8080 -v "$(pwd)/data:/app/data" -v "$(pwd)/logs:/app/logs" \
  aladdin0414/hellodoc:latest
```

Open `http://localhost:8080` and sign in as `admin` with the `ADMIN_PASSWORD` from `.env` (`grep '^ADMIN_PASSWORD=' .env`).

</details>

<details>
<summary>Backup, restore, and troubleshooting failed first installs</summary>

Stop writes before backing up. From the Compose directory, save `.env`, the database dump, and uploads securely:

```bash
docker compose -f docker-compose.hub.yml exec -T hellodoc-db pg_dump -U "$(grep '^DB_USERNAME=' .env | cut -d= -f2-)" -d hellodoc -Fc > hellodoc-db.dump
tar -cf hellodoc-data.tar data
```

To restore into a new empty directory, place the same Compose version and `.env` there, extract the uploads, start PostgreSQL, wait for readiness, restore the database, and start the app:

```bash
tar -xf hellodoc-data.tar
docker compose -f docker-compose.hub.yml up -d hellodoc-db
docker compose -f docker-compose.hub.yml exec -T hellodoc-db pg_isready -U postgres -d hellodoc
docker compose -f docker-compose.hub.yml exec -T hellodoc-db pg_restore -U postgres -d hellodoc --exit-on-error < hellodoc-db.dump
docker compose -f docker-compose.hub.yml up -d
```

Replace `postgres` with `DB_USERNAME` from `.env`. Restore only into an empty database, never directly over a production database; test recovery before upgrading.

If an old image failed on its first install with `kb_knowledge_base does not exist`, and you have confirmed that its database contains no data worth keeping, stop Compose, rename `postgres-data` as a backup, and restart with the fixed image to initialize a fresh database.

</details>

---

## Connect an MCP Client

1. Sign in to HelloDoc and create a token under **MCP access tokens** in the avatar menu (shown once, revocable anytime).
2. Connect any client supporting **Streamable HTTP** and Bearer tokens to `https://your-server/api/mcp`.

For example, configure **Codex**:

```bash
codex mcp add hellodoc --url https://docs.example.com/api/mcp --bearer-token-env-var HELLODOC_MCP_TOKEN
```

Clients limited to stdio can use `hellodoc-mcp-bridge`. See the [MCP Guide](docs/mcp-guide.md) for permissions, pagination, concurrency conflicts, and retry behavior.

---

## Tech Stack & Repository Layout

- **Frontend:** Vue 3, TypeScript, Vite
- **Backend:** Java 17, Spring Boot 3, Spring Data JPA, PostgreSQL
- **Desktop:** Electron

```text
hellodoc/
├── hellodoc-client/       Vue web frontend
├── hellodoc-server/       Spring Boot server
├── hellodoc-desktop/      Electron client
├── hellodoc-mcp-bridge/   Legacy stdio MCP bridge
├── deploy/                Docker and remote deployment configuration
├── docs/mcp-guide.md      MCP setup and tool reference
├── .env.example           Local development and remote deployment template
├── dev.sh                 Local development launcher
└── build.sh               Web and server build script
```

---

## Local Development

Requirements: Java 17, PostgreSQL, Node.js `^20.19.0` or `>=22.12.0`, and npm.

```bash
git clone https://github.com/aladdin0414/hellodoc.git
cd hellodoc
cp .env.example .env
psql -U postgres -c "CREATE DATABASE hellodoc;"
npm ci --prefix hellodoc-client
```

Set the database connection, `JWT_SECRET`, and `ADMIN_PASSWORD` in `.env` (and model keys if you need AI features). Start PostgreSQL, then run:

```bash
npm run dev
```

- Web: `http://localhost:3000` · API: `http://localhost:8080` · Mobile Web: `http://localhost:3000/m`
- `dev.sh` terminates existing processes on frontend port `3000` and the configured backend port. Run `npm run dev:server` and `npm run dev:client` separately to keep them.

<details>
<summary>Common build & test commands</summary>

```bash
# Build the web frontend and server into dist/
npm run build

# Run server tests
(cd hellodoc-server && ./gradlew test)

# Run MCP Bridge tests
(cd hellodoc-mcp-bridge && npm ci && npm test)

# Start desktop development
(cd hellodoc-desktop && npm install && npm run dev)
```

See the [deployment guide](deploy/README.md) for desktop packaging and remote deployment options.

</details>

---

## Configuration

| Variable | Purpose |
| --- | --- |
| `DB_URL`, `DB_USERNAME`, `DB_PASSWORD` | PostgreSQL connection for local development. Docker Hub Compose sets `DB_URL` automatically. |
| `JWT_SECRET` | JWT signing secret; use a random value of at least 64 bytes. |
| `ADMIN_PASSWORD` | Initial password for `admin`; does not reset an existing account. |
| `SERVER_PORT` | Backend / Docker host port; defaults to `8080`. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` | OpenAI-compatible AI model configuration. |
| `VITE_API_TARGET`, `VITE_WS_TARGET` | API and WebSocket proxy targets for local frontend dev. |
| `HELLODOC_PUBLIC_URL` | Optional public URL for MCP document source links. |

See [.env.example](.env.example) for the complete template and [docker-compose.hub.yml](deploy/docker-compose.hub.yml) for Compose variables.

---

## License

[MIT License](LICENSE)
