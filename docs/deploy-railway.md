# Deploying Loki to Railway (demo)

Loki keeps its data in two SQLite files and runs a heartbeat inside the server, so it needs a server that stays up and a disk that survives restarts. Railway gives you both. Expect about 5 dollars a month after the trial credit.

## Steps

1. Put the code on GitHub (a private repo is fine). `.env` and `data/` are git-ignored, so no keys go up.
2. In Railway: New Project, Deploy from GitHub repo, pick the repo. It builds with `railway.json`.
3. Add a volume: the service's Settings, Volumes, mount path `/data`.
4. Add the variables (service, Variables). Copy the values from your local `.env`, then set these:
   - `LOKI_DB_PATH=/data/loki.db`
   - `LOKI_CHECKPOINT_PATH=/data/loki-checkpoints.db`
   - The three Clerk variables from `.env.example`, set up as in "Sign-in" in `docs/deploy-render.md`.
   - `LOKI_PUBLIC_URL=` the Railway URL, after step 5. Only needed for the HeyReach webhook.
   - Leave `LOKI_HEARTBEAT_SECONDS` at 20 (or raise it to 60 to spend less on the model).
5. Settings, Networking, Generate Domain. Open the link and sign in.
6. HeyReach (if used): register the webhook as `<your url>/api/webhooks/heyreach?secret=<HEYREACH_WEBHOOK_SECRET>`. This one route skips sign-in and checks its own secret.

## Without GitHub

Install the Railway CLI, then from this folder: `railway login`, `railway init`, `railway up`. Set the variables and the volume in the dashboard as above.

## Notes

- Keep a single instance. The run lock and heartbeat live inside the process, so two instances would start the same mission twice.
- The disk keeps missions between deploys. "Reset demo" in Demo tools clears them.
- Rotate any key that was ever pasted into a chat or a screenshot before you share the link.
