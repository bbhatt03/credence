# @agent-registry/verifier

> Status: **scaffold only** (M0). Implementation milestone: **M4**.

## Purpose

Public npm package used by MCP servers, authorization servers and gateways: fetches the signed trust feed, verifies it against a pinned root key, caches it, and answers `check({ clientIdUrl })`. Fails open and never throws.

## Install

Not published yet. Inside the monorepo: `pnpm install` at the repo root.

## Usage

To be documented in M4.

## Security notes

Minimal dependencies (target: `jose` only). Works on Workers, Node ≥ 22, Deno and Bun using Web-standard APIs. Kept `private` until the M7 release process (Changesets + npm provenance) exists.
