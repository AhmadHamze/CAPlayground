# Deploying to Cloudflare

The site is static files (HTML, JS, CSS and one `.wasm` file) hosted on **Cloudflare Workers with Static Assets**, on the free plan. Cloudflare watches the GitHub repo: a push to `main` builds and deploys the site; a push to any other branch builds a preview (useful as a check that the branch passes).

You only need to do the steps below once. Cloudflare's dashboard changes its labels from time to time; if a name below doesn't match exactly, look for the closest equivalent.

## What it costs

Nothing. All of this is on free plans:
- **Workers Free plan**: every account has it; there is nothing to select or buy. You do **not** need the "Network and CDN" (domain) plans; those are for domains you own.
- **workers.dev subdomain**: free. The site will live at `https://caplayground.<your-subdomain>.workers.dev`.
- **Workers Builds**: 3,000 build minutes a month on the free plan, 20-minute limit per build. One of our builds should take a few minutes, mostly downloading the Rust toolchain.
- **Web Analytics**: free, cookie-less.

## 1. Pick your workers.dev subdomain

1. Log in at <https://dash.cloudflare.com>.
2. Open **Workers & Pages** in the sidebar (it may be under **Compute**).
3. The first time, Cloudflare asks you to choose a subdomain, e.g. `ahmad` → `ahmad.workers.dev`. Every Worker you create gets an address under it. You can change it later, but links you've shared would break.

## 2. Connect the GitHub repo

1. In **Workers & Pages**, click **Create** and choose to **import a repository** (Git integration).
2. Connect your GitHub account. When GitHub asks which repositories the Cloudflare app can access, choose **Only select repositories** and pick this one.
3. Configure the project:

   | Setting | Value |
   |---|---|
   | Project / Worker name | `caplayground` (must match `name` in `wrangler.jsonc`) |
   | Production branch | `main` |
   | Build command | `./scripts/cloudflare-build.sh` |
   | Deploy command | `npx wrangler deploy` (the default) |
   | Root directory | `/` (the default) |

   You don't need to set Node or pnpm versions: Cloudflare reads Node from `.nvmrc` and pnpm from the `packageManager` field in `package.json`. It runs `pnpm install` before the build command.

4. Save and deploy. The first build installs Rust, runs every check (`pnpm check`), builds, and deploys. Watch the build log; when it finishes, the URL is shown on the Worker's page.

What the build command does (`scripts/cloudflare-build.sh`): installs a minimal Rust toolchain if missing, runs `pnpm check` (typecheck, lint, all tests), then `pnpm build`. If any check fails, the build fails and **nothing is deployed**; the previous version stays live.

## 3. Turn on preview builds for branches

This gives every pushed branch the same checks as a production build, without deploying it to the live site.

1. Open the Worker → **Settings** → **Build** → **Branch control**.
2. Enable **preview builds** for non-production branches.
3. Leave the preview command at its default, `npx wrangler preview`. It creates a Preview with its own URL and does not replace the live site. It needs the `previews` block in `wrangler.jsonc`, which is already there; without it, the build passes but the preview step fails with "Your Wrangler configuration is missing a `previews` block".

From then on, pushing a branch shows a pass/fail build in Cloudflare (and, through the GitHub app, as a check next to the commit on GitHub).

Optional: under **Build cache**, click **Enable** to cache the pnpm store between builds (it doesn't cache Rust).

## 4. Set up Web Analytics

1. In the dashboard sidebar, open **Observability** → **Analytics** → **Web analytics**.
2. Enter the hostname `caplayground.<your-subdomain>.workers.dev`.
3. If asked how to install, choose the **JavaScript snippet** (manual) option, not automatic setup; automatic setup only works for domains proxied through Cloudflare.
4. The snippet looks like `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "abc123..."}'></script>`. Copy **only the token value** (`abc123...`). Don't paste the snippet anywhere; the build injects it.
5. Open the Worker → **Settings** → **Build** → **Variables and secrets** (the *build* variables, not the runtime ones) and add:
   - Name: `VITE_CF_BEACON_TOKEN`
   - Value: the token
6. Trigger a new build: retry the latest build from the **Deployments** tab, or push a commit.

The token isn't really a secret (it ends up in the page's HTML for every visitor), but keeping it out of the repo means forks don't send data to your dashboard. Local builds and builds without the variable simply skip analytics and print a warning.

## 5. Check that everything works

- [X] `https://caplayground.<your-subdomain>.workers.dev` loads.
- [X] Go to `/2d` and **refresh the page**: it must not 404.
- [X] `/about` says "WebAssembly module loaded (interface v1)".
- [X] View the page source: the `cloudflareinsights` beacon script is near the end of `<body>`.
- [X] Within a few minutes of visiting, the visit appears in **Web Analytics** (ad blockers may hide your own visits; try a private window with extensions off).
- [X] A failing check blocks the build: on a throwaway branch, break a test (e.g. change an expected value in `src/engine/wasm.test.ts`), push it, and see the preview build fail in Cloudflare. Delete the branch afterwards.
