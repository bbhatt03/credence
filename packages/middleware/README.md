# @agent-registry/middleware

> Status: **scaffold only** (M0). Implementation milestone: **M4**.

## Purpose

Hono and Express adapters (subpath exports) that run the verifier, attach the result to the request context and optionally enforce a policy function.

## Install

Not published yet. Inside the monorepo: `pnpm install` at the repo root.

## Usage

To be documented in M4.

## Security notes

Adapters never turn a verifier failure into a thrown error; policy decides.
