# QA backend and browser tests

Anything that needs a database or a running app uses the `moneo-qa` stack (port 54522, secrets in `.env.qa`), never the owner's. It is disposable: `docker compose -p moneo-qa down -v` and `npm run setup -- --qa` start it fresh.

1. `npm run setup -- --qa` creates or upgrades it, `npm run qa:auth` signs the QA user in for an hour.
2. `npm run qa:server` runs this checkout on http://localhost:3100. `QA_PORT` picks another port when a different checkout already owns that one.
3. `npm run qa:shots -- <label> home money/transactions` photographs pages in light, dark and on a phone, and fails on any console error.
4. `npm run qa:reset` empties the workspace.

- A spec is a whole journey, sets up the state it needs and cleans up in `finally`. One worker: specs share a workspace.
- Wait for the thing itself, never for time.
- A nightly run keeps the issue "Nightly browser suite is failing" up to date. Fix what it lists before adding a spec.

Kinds of specs, CI and timings: `e2e/README.md`.
