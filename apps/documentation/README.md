# @admin-kit/documentation

The Admin Kit docs, built with Astro Starlight.

```bash
bun run docs                                    # from the repo root: http://localhost:4322
bun run build --filter=@admin-kit/documentation # static build into dist/
```

The site is https://admin-kit.niway.dev. `.github/workflows/deploy-docs.yml` deploys it to Cloudflare Workers when a change under `apps/documentation` reaches `main`.

`src/content/docs/agents.md` is what coding agents follow to install the kit. Keep it true when the CLI or the install steps change. `starlight-llms-txt` generates `/llms.txt` and `/llms-full.txt` from the same pages.
