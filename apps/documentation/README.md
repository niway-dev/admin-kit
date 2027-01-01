# @admin-kit/documentation

The Admin Kit landing page and docs, built with Astro Starlight.

```bash
bun run docs                                    # from the repo root: http://localhost:4322
bun run build --filter=@admin-kit/documentation # static build into dist/
```

The site is https://admin-kit.niway.dev. `.github/workflows/deploy-docs.yml` deploys it to Cloudflare Workers when a change under `apps/documentation` reaches `main`.

`src/content/docs/agents.md` is what coding agents follow to install the kit. Keep it true when the CLI or the install steps change. `starlight-llms-txt` generates `/llms.txt` and `/llms-full.txt` from the same pages.

## Design

`src/styles/theme.css` holds the tokens for the dark and light themes, `src/styles/docs.css` the Markdown styles, `src/components/starlight/` the replaced Starlight components and `src/components/home/` the landing page. How they fit together, and why, is in [docs/features/documentation-site.md](../../docs/features/documentation-site.md).

`src/content/docs/index.md` is not what visitors see at `/`: it feeds `/llms.txt`. Edit the landing page in `src/components/home/`.
