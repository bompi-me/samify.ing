# Contributing to samify.ing

Thanks for helping improve **samify.ing**!

## Local development

1. Install **Node.js 22+** and dependencies:
   ```sh
   npm install
   ```
2. Start the local Vite + Cloudflare Worker (`workerd`) dev server:
   ```sh
   npm run dev
   ```
   Local dev starts unlocked with the built-in **Apex Demo** template skin (`public/textures/skins/apex-demo/`) so you can work on the 3D viewport, shaders, UI controls, and `.dds` `.zip` exporter without needing Twitch OAuth credentials or private subscriber skin archives.
3. To test a custom `4096×4096` PNG Trackmania skin archive locally, drag and drop your `.zip` directly onto the 3D viewport (see [`docs/artist-skin-guide.md`](docs/artist-skin-guide.md)).

## Submitting a Pull Request

1. Fork the repository and create a feature or bugfix branch from `main`.
2. Verify TypeScript compilation and the production bundle before pushing:
   ```sh
   npm run build
   ```
3. Open a Pull Request against `main` with a clear summary of what changed and screenshots/clips for UI or shader updates.

## Deployment & Security

- Pull Requests run automated build & type checks (`.github/workflows/ci.yml`) with read-only permissions and no production secrets.
- Merging into `main` does **not** automatically deploy to `https://samify.ing`. Production releases require manual trigger and maintainer approval inside the protected `production` GitHub Environment.
- Never commit `.dev.vars`, API tokens, or private artist `.zip` / `.spp` source archives.
