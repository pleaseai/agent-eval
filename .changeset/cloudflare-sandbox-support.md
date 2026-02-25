---
'@vercel/agent-eval': minor
---

Add Cloudflare Sandbox as a third backend alongside Vercel and Docker. The new `CloudflareSandboxManager` communicates with a user-deployed Cloudflare Worker proxy via HTTP, requiring no additional npm dependencies. Configure with `CLOUDFLARE_SANDBOX_URL` environment variable or `sandbox: 'cloudflare'` in experiment config.
