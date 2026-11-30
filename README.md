# samify.ing

Interactive 3D Trackmania 2020 `StadiumCar` paint studio for Samifying's Twitch community. Built with React 19, Three.js, Vite 6, Tailwind CSS v4, daisyUI v5, and Cloudflare Workers.

Opening `/` launches directly into the 3D `StadiumCar` studio. Anyone can preview two-color gradients or solid paints, adjust the gradient angle across the grayscale paintable regions, orbit the car inside the `Stadium Showcase` arena, and test custom `.zip` skins in the browser without logging in.

- **Adaptive `Low` (`Lite`) and `High` (`HD`) 3D rendering:** Phones, tablets, low-memory devices, and integrated GPUs start in `Low` mode automatically (with a manual `Low` / `High` switch in the left drawer). `Low` uses `1024×1024` `/1k/` textures (`4×` less VRAM), loads one HDR mood at a time, and throttles idle frames.
- **Client-side Trackmania `.dds` `.zip` exporter:** Subscribers and admins can unlock and download game-ready Trackmania 2020 `.zip` skin archives (`Skin_*.dds`, `Details_*.dds`, `Wheels_*.dds`, `Glass_*.dds`, `Icon.tga` / `Icon.dds`, and `horn.wav` with full DXT1/DXT5/BC4/BC5 mipchains) compiled directly in the browser. All 20 Standard skins (`Liquid Gold`, `Pure Silver`, and `9 × Black & White`) are included with an active Twitch subscription, while Custom skins unlock per `(skin_id, config_hash)` for `1 CR` (`+1` Tier 1, `+2` Tier 2, `+5` Tier 3 per month, synced automatically across month rollovers and tier upgrades).
- **Browser `.zip` skin tester and admin publisher:** Artists and admins can drop a `4096×4096` PNG `.zip` ([Artist skin specification](docs/artist-skin-guide.md)) directly onto the 3D viewport (or open **Test Skin .ZIP** / **Skins** in the left drawer) to preview their textures on the 3D car and download game-ready `.dds` `.zip` archives. Only admins (`samifying`, `bompi_me`, or D1-assigned admins) can publish skins to Cloudflare R2 and D1.
- **Role management & launch gate:** `samifying` and `bompi_me` are hardcoded admins. From the **Access** drawer, admins can assign `artist` or `admin` roles by Twitch username (even before first login) and toggle **Site Visibility** between **Staff** (locked to admins & artists), **Subs** (default launch gate for active Samifying Twitch subscribers + staff), and **Public**.

## Local development

Requires Node.js 20.19+ (or 22.12+).

```sh
npm install
npm run dev
```

`@cloudflare/vite-plugin` runs both the Vite client and the Cloudflare Worker (`worker/index.ts`) inside local `workerd` during `npm run dev` and `npm run preview`. Copy `.dev.vars.example` to `.dev.vars` to test Twitch OAuth locally.

```sh
npm run build           # Type-check app + Worker and build dist/
npm run preview         # Preview production build locally in workerd
npm run cf-typegen      # Regenerate worker-configuration.d.ts from wrangler.jsonc
npm run deploy:dry-run  # Validate Worker + static asset bundle without publishing
```

## Cloudflare setup and deployment

Cloudflare Workers Static Assets serves all static files (`HTML`, `JS`, `CSS`, self-hosted WOFF2 fonts, `.glb` models, `.hdr` skies, `.webp` textures, and animated flag VAT data) with edge caching and security headers from `public/_headers`. Every file in `public/` stays under Cloudflare's `25 MiB` static asset limit.

`wrangler.jsonc` sets `"run_worker_first": ["/api/*"]`. Static asset requests resolve at the edge without waking the Worker, while `/api/*` requests run in `worker/index.ts`.

### Connecting Cloudflare D1, R2, and Twitch OAuth for production

1. Sign in to Cloudflare:
   ```sh
   npx wrangler login
   npx wrangler whoami
   ```
2. Create the D1 database and R2 bucket, uncomment `"d1_databases"` and `"r2_buckets"` in `wrangler.jsonc`, and apply migrations:
   ```sh
   npx wrangler d1 create samify-credits
   npx wrangler r2 bucket create samify-skin-templates
   npx wrangler d1 migrations apply samify-credits --remote
   npm run cf-typegen
   ```
3. Set the Twitch OAuth and session secrets (see `.dev.vars.example`):
   ```sh
   npx wrangler secret put TWITCH_CLIENT_ID
   npx wrangler secret put TWITCH_CLIENT_SECRET
   npx wrangler secret put TWITCH_BROADCASTER_ID
   npx wrangler secret put ADMIN_TWITCH_IDS
   npx wrangler secret put SESSION_SECRET
   ```
4. Run a dry-run check and deploy:
   ```sh
   npm run deploy:dry-run
   npm run deploy
   ```
5. `samify.ing` is bound as a Worker Custom Domain in `wrangler.jsonc`. Toggle **Site Visibility** between **Staff**, **Subs**, and **Public** in the **Access** drawer as needed.

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and Pull Request guidelines, [DESIGN.md](DESIGN.md) for the UI design system, [docs/README.md](docs/README.md) for the artist skin specification and technical notes, and [LICENSE](LICENSE) for source-available licensing terms.
