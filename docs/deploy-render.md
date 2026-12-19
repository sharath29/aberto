# Deploying Loki to Render

One service, one disk. The app and its SQLite database live together; there is no separate database to run or sync.

## Create it

1. In the Render dashboard, open the workspace, then New, Blueprint, and pick this repository and the `main` branch. Render reads `render.yaml`.
2. Render asks for each variable marked `sync: false` in `render.yaml`. Copy the values from `.env.render`. Set `LOKI_PUBLIC_URL` to the service's address once Render shows it.
3. The blueprint attaches a 5 GB disk at `/var/data` and sets `LOKI_DB_PATH=/var/data/loki.db` and `LOKI_SHARED_DB=1`, so the app's tables and the agent's saved conversations are one file on the disk. The file survives deploys and restarts.
4. Point the HeyReach webhook at `https://<the service>/api/webhooks/heyreach`.

A disk keeps the service to one instance and means a deploy briefly interrupts it. The app runs one agent loop, so that is all it needs. Render takes daily snapshots of the disk.

## Moving an existing database onto it

Copy the SQLite file to `/var/data/loki.db.import` with `scp`, SSH in, move it to `/var/data/loki.db` (and delete any `loki.db-wal` and `loki.db-shm` beside it), then restart the service. Missions saved from another running app can be put into the file first with `scripts/import-backup.ts`.

## Sign-in (Clerk)

Everyone signs in with Google, and each user gets their own playbook, missions, Needs you queue and memories.

1. Create a Clerk app with Google as the only sign-in method. Put its two keys in `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
2. For production, add your own Google OAuth client and your domain in Clerk.
3. Limit who gets in: Clerk dashboard, Access mode, then Allowlist your own email domain (may need a paid plan) or Invite-only (free).

With no Clerk keys the app is open and everything belongs to the user `demo`.

### Existing data

Missions and the playbook made before sign-in belong to `demo`. After your first sign-in, copy your Clerk user id from the Clerk dashboard and run once on the Render shell:

```
LOKI_DB_PATH=/var/data/loki.db npx tsx scripts/assign-owner.ts user_xxx
```

### Shared senders

Email (`NYLAS_GRANT_ID`) and LinkedIn (`LOKI_LINKEDIN_ACCOUNT_IDS`) are one sender each for all users. While every LinkedIn touch targets `LOKI_LINKEDIN_TEST_PROFILE`, a reply is matched to the newest open touch across all missions, so with two users sending it can be filed under the wrong one.
