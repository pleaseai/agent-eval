# Plan: Cloudflare Sandbox Support

## Overview

- **Source**: Feature description: "vercel sandbox 외에 추가로 cloudflare sandbox 를 지원합니다"
- **Issue**: pleaseai/agent-eval#2
- **Created**: 2026-02-10
- **Approach**: Pattern-Matching (follow existing Vercel/Docker sandbox patterns)

## Context

### Problem

The agent-eval framework currently supports two sandbox backends (Vercel and Docker). Users who use Cloudflare infrastructure need a third backend option to run AI agent evaluations in Cloudflare Sandbox containers.

### Requirements Summary

- Add `CloudflareSandboxManager` class implementing the `Sandbox` interface
- Follow HTTP Proxy Worker pattern (communicates with user-deployed Cloudflare Worker)
- No new npm dependency required (uses native `fetch`)
- Support auto-detection via `CLOUDFLARE_SANDBOX_URL` environment variable
- Integrate with existing factory, config validation, and agent systems

### Constraints

- `@cloudflare/sandbox` SDK cannot be used outside Cloudflare Workers (requires `DurableObjectNamespace` binding)
- No official REST API from Cloudflare for sandbox operations
- Must follow existing patterns exactly (factory, interface, type unions)
- Only acceptable env vars: `CLOUDFLARE_SANDBOX_URL`, `CLOUDFLARE_API_TOKEN`

### Non-Goals

- Building the Cloudflare Worker proxy itself (that is a separate deployment artifact)
- Adding new agent types
- Refactoring the existing `AnySandbox` pattern into a centralized type

## Architecture Decision

**Chosen: HTTP Proxy Worker Pattern**

`CloudflareSandboxManager` communicates with a user-deployed Cloudflare Worker that wraps the `@cloudflare/sandbox` SDK. The manager is a thin HTTP client that maps sandbox operations to REST calls using native `fetch`.

**Reasoning:**
- The `@cloudflare/sandbox` SDK requires a `DurableObjectNamespace` binding only available in Workers runtime
- This is analogous to how Vercel backend works - `@vercel/sandbox` talks to Vercel's cloud over the network
- No external dependency needed (Node 18+ has native `fetch`)
- Clean separation: agent-eval is the client, Cloudflare Worker is the server

**Auto-detection priority:**
1. Explicit backend (`sandbox: 'cloudflare'`) - highest priority
2. `VERCEL_TOKEN` / `VERCEL_OIDC_TOKEN` present -> `'vercel'`
3. `CLOUDFLARE_SANDBOX_URL` present -> `'cloudflare'`
4. Fallback -> `'docker'`

## Tasks

- [ ] T001 [P] Add 'cloudflare' to SandboxBackend type (file: packages/agent-eval/src/lib/types.ts)
- [ ] T002 [P] Add 'cloudflare' to Zod schema enum (file: packages/agent-eval/src/lib/config.ts)
- [ ] T003 Create CloudflareSandboxManager class (file: packages/agent-eval/src/lib/cloudflare-sandbox.ts, depends on T001)
- [ ] T004 Update sandbox factory and backend resolution (file: packages/agent-eval/src/lib/sandbox.ts, depends on T003)
- [ ] T005 Update AnySandbox type in shared agent utilities (file: packages/agent-eval/src/lib/agents/shared.ts, depends on T003)
- [ ] T006 [P] Update AnySandbox type in claude-code agent (file: packages/agent-eval/src/lib/agents/claude-code.ts, depends on T003)
- [ ] T007 [P] Update AnySandbox type in codex agent (file: packages/agent-eval/src/lib/agents/codex.ts, depends on T003)
- [ ] T008 [P] Update AnySandbox type in opencode agent (file: packages/agent-eval/src/lib/agents/opencode.ts, depends on T003)
- [ ] T009 Add Cloudflare sandbox public exports (file: packages/agent-eval/src/index.ts, depends on T003)
- [ ] T010 Create unit tests for CloudflareSandboxManager (file: packages/agent-eval/src/lib/cloudflare-sandbox.test.ts, depends on T003)
- [ ] T011 Update README with Cloudflare sandbox documentation (file: README.md, depends on T004)
- [ ] T012 Add changeset for version management (depends on T011)

## Dependencies

**Parallel Group 1**: T001, T002 (type system updates, independent)
**Sequential**: T001 -> T003 -> T004 (core implementation chain)
**Parallel Group 2**: T005, T006, T007, T008 (agent type updates, all depend on T003)
**Sequential**: T003 -> T009 (exports depend on implementation)
**Sequential**: T003 -> T010 (tests depend on implementation)
**Sequential**: T004 -> T011 -> T012 (docs and changeset after integration)

## Key Files

### Create

- `packages/agent-eval/src/lib/cloudflare-sandbox.ts` - CloudflareSandboxManager class (~220 LOC)
- `packages/agent-eval/src/lib/cloudflare-sandbox.test.ts` - Unit tests with mock fetch (~150 LOC)

### Modify

- `packages/agent-eval/src/lib/types.ts` - Add `'cloudflare'` to `SandboxBackend` union (line 54)
- `packages/agent-eval/src/lib/config.ts` - Add `'cloudflare'` to Zod enum (line 47)
- `packages/agent-eval/src/lib/sandbox.ts` - Import CloudflareSandboxManager, update `resolveBackend()`, `getSandboxBackendInfo()`, `createSandbox()`, `verifyNoTestFiles()`
- `packages/agent-eval/src/lib/agents/shared.ts` - Add import + update `AnySandbox` type (line 10)
- `packages/agent-eval/src/lib/agents/claude-code.ts` - Add import + update `AnySandbox` type (line 25)
- `packages/agent-eval/src/lib/agents/codex.ts` - Add import + update `AnySandbox` type (line 25)
- `packages/agent-eval/src/lib/agents/opencode.ts` - Add import + update `AnySandbox` type (line 24)
- `packages/agent-eval/src/index.ts` - Add Cloudflare exports
- `README.md` - Add Cloudflare sandbox section

### Reuse

- `packages/agent-eval/src/lib/sandbox.ts` -> `collectLocalFiles()` - already backend-agnostic
- `packages/agent-eval/src/lib/sandbox.ts` -> `splitTestFiles()` - already backend-agnostic
- `packages/agent-eval/src/lib/agents/shared.ts` -> `runValidation()` - works via AnySandbox
- `packages/agent-eval/src/lib/agents/shared.ts` -> `createVitestConfig()` - works via AnySandbox
- `packages/agent-eval/src/lib/agents/shared.ts` -> `captureGeneratedFiles()` - works via AnySandbox

## Verification

### Automated Tests

- [ ] CloudflareSandboxManager.create() calls POST /sandbox and stores sandboxId
- [ ] runCommand() correctly serializes command, args, env to JSON
- [ ] runShell() delegates to runCommand('bash', ['-c', ...])
- [ ] readFile() returns content from response
- [ ] writeFiles() sends files as JSON
- [ ] uploadFiles() converts Buffer to base64 before sending
- [ ] stop() calls POST /sandbox/:id/stop
- [ ] Error handling: non-200 responses throw descriptive errors
- [ ] Missing CLOUDFLARE_SANDBOX_URL throws in constructor
- [ ] Config validation accepts sandbox: 'cloudflare'
- [ ] resolveBackend() returns 'cloudflare' when CLOUDFLARE_SANDBOX_URL is set
- [ ] TypeScript compilation succeeds with no errors

### Manual Testing

- [ ] Run with sandbox: 'cloudflare' in experiment config against a deployed Worker proxy
- [ ] Verify auto-detection works when CLOUDFLARE_SANDBOX_URL is set
- [ ] Verify existing Vercel and Docker backends are unaffected

### Acceptance Criteria Check

- [ ] CloudflareSandboxManager implements Sandbox interface from types.ts
- [ ] All agents can use Cloudflare sandbox via AnySandbox type
- [ ] Factory function createSandbox() dispatches correctly for 'cloudflare'
- [ ] No new npm dependencies added
- [ ] README documents Cloudflare sandbox setup and usage
