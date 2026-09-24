# @agent-registry/registry-api

> Status: **scaffold only** (M0). Implementation milestone: **M2**.

## Purpose

Registry API: Hono on Cloudflare Workers with D1, R2 and Cron Triggers (auth, orgs, domain + CIMD verification, admin review, revocation, feed signing, transparency log).

## Install

Not published yet. Inside the monorepo: `pnpm install` at the repo root.

## Usage

To be documented in M2.

## Security notes

Holds the feed signing key as a Workers secret. Secrets only via `wrangler secret`; `.dev.vars` is git-ignored.
