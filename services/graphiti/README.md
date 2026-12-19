# Aberto graph service

A small FastAPI service that gives Aberto a temporal knowledge graph of each account. It wraps
[graphiti-core](https://github.com/getzep/graphiti) 1.0 on FalkorDB, with Claude doing the extraction and OpenAI doing the embeddings.
The Next.js app talks to it over HTTP (`GRAPHITI_URL`); nothing else touches the database.

Each mission is one group, and each group is its own FalkorDB graph, so deleting a mission's group removes all of it.
The mission id is sent as `group_id` as is. graphiti-core accepts letters, digits, dashes and underscores, so a UUID passes
through untouched; anything else is mapped to a safe id inside the service.

## Run it

With Docker (FalkorDB and the service, from the repo root):

```
docker compose up -d graphiti        # add --build after changing the code
curl localhost:8100/healthz          # {"ok": true} once the database is reachable and indices are built
```

The service listens on 127.0.0.1:8100 and FalkorDB on 127.0.0.1:6379 (set `FALKORDB_HOST_PORT` to move it). Data lives in the
`falkordb-data` volume. The compose file reads the repo-root `.env` for the two API keys.

Without Docker, with a FalkorDB reachable on `FALKORDB_HOST`/`FALKORDB_PORT`:

```
cd services/graphiti
uv sync
ANTHROPIC_API_KEY=... OPENAI_API_KEY=... uv run uvicorn app.main:app --port 8100
```

Tests (pure logic, no network): `cd services/graphiti && uv run pytest`.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | required | Claude for extraction and deduplication |
| `OPENAI_API_KEY` | required | `text-embedding-3-small` embeddings (also the unused reranker client) |
| `GRAPHITI_LLM_MODEL` | `claude-opus-5-5` | Main model, for extraction and deduplication. Any current Claude model works: `app/llm.py` asks for JSON with structured outputs instead of graphiti-core's forced tool call, which Opus 5.5 and Sonnet 5.5 reject |
| `GRAPHITI_LLM_EFFORT` | `low` | Effort for every extraction call (`low` to `max`). Higher is slower per episode |
| `GRAPHITI_SMALL_MODEL` | `claude-haiku-5-5` | Summaries and timestamp lookups |
| `FALKORDB_HOST` / `FALKORDB_PORT` | `localhost` / `6379` | Database |
| `FALKORDB_USERNAME` / `FALKORDB_PASSWORD` | empty | Only if the database has auth |
| `GRAPHITI_TELEMETRY_ENABLED` | `false` | graphiti-core's usage reporting, off by default here |
| `GRAPHITI_API_KEY` | unset | When set, every route except `/healthz` needs it in an `x-api-key` header. Unset means open, which is fine on 127.0.0.1 only |

## Endpoints

All bodies are JSON and errors are `{ "detail": "..." }`. The shapes match `src/graph/types.ts` in the app.

- `GET /healthz` returns `{ "ok": true }`, or 503 while the database is down.
- `POST /episodes` with `{ group_id, name, body, kind, source_description, reference_time, default_basis?, default_source? }`
  extracts facts from text with Claude and returns `{ episode_uuid, nodes, edges }` for what it touched. Takes several seconds.
  `kind` is one of `finding`, `brief`, `sent_email`, `sent_linkedin`, `reply`, `seller_chat`; `source_description` is prefixed with it
  if it does not start with it. On edges the episode creates, an empty basis takes `default_basis` (known if none), and
  `default_basis: "inferred"` forces inferred even when the LLM said known. `default_source` fills an empty source.
  Episodes of one group run one at a time.
- `POST /facts` with `{ group_id, source: {name, type, attributes?}, target: {...}, relation, fact, basis, confidence?, source_text?, valid_at? }`
  adds one fact without the LLM deciding it. Nodes are matched by name inside the group, ignoring case and spacing, and
  attributes are merged onto them. Returns `{ edge }`.
- `POST /facts/{uuid}/confirm` with `{ group_id }` sets basis known, confidence 1.0, verdict confirmed. Returns `{ edge }`.
- `POST /facts/{uuid}/reject` with `{ group_id }` sets verdict rejected and `expired_at` / `invalid_at` to now. The edge stays
  stored. Returns `{ edge }`. Both return 404 when the uuid is not in that group.
- `GET /graph?group_id=...` returns `{ nodes, edges, episodes }`, retired edges included. An unknown group is empty, not 404.
- `POST /search` with `{ group_id, query, limit? }` runs Graphiti's hybrid search over facts and returns `{ edges }`,
  leaving out facts the seller rejected.
- `DELETE /groups/{group_id}` drops the group's graph. Returns `{ "ok": true }`, also when it did not exist.

## The ontology

Nodes are `Person` (title, role), `Team`, `Topic` and `Company`. Relations are `REPORTS_TO`, `MEMBER_OF`, `LEADS`, `WORKS_AT`,
`CHAMPIONS`, `OWNS`, `INTRODUCED`, `CAN_BLOCK` and `MENTIONS`, each with `basis` (known, inferred or unknown), `confidence`
and `source`, plus `verdict` once the seller confirms or rejects it. See `app/ontology.py` for the wording the LLM sees and
the table of which relations may join which node types.

## Layout

- `app/logic.py`: pure helpers (group id mapping, name matching, basis defaults, flattening), covered by `tests/`.
- `app/ontology.py`: entity and edge types, the edge type map, extraction instructions.
- `app/service.py`: the graphiti-core calls. `app/main.py`: the routes. `app/schemas.py`: request and response bodies.
