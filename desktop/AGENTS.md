# Desktop app

Electron starts a bundled Postgres and the same Next.js server as a standalone build. The owner has no Docker, Node.js, terminal or `.env`.

- It opens as an app does: its own window at once, then Today. Never a list of steps.
- It lives on `http://localhost:47300`, or the port saved in `shell.json`. Desktop-only behaviour reads `MONEO_DESKTOP_*` at runtime; `NEXT_PUBLIC_*` is unset at build.
- Sign-ins open in the system browser and come back through the loopback callbacks and `desktop/src/bridge.ts`. The window opens only Moneo's own pages and allows only the microphone and copying.
- A new service, native module or data folder must reach `scripts/desktop/fetch-backend.mjs`, the start order, backup and restore, and `desktop/electron-builder.config.cjs`.
- Keep the security fuses. `npm run desktop:smoke` drives the packaged app and reads them back.
- Try it with `MONEO_DESKTOP_HOME` set to a scratch folder, never on the installed app's data.

Building, folders and releasing: `desktop/README.md`.
