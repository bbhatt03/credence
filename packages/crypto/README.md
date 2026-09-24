# @agent-registry/crypto

> Status: **scaffold only** (M0). Implementation milestone: **M1**.

## Purpose

Internal helpers: RFC 8785 JSON canonicalization, SHA-256 hashing, compact JWS sign/verify (EdDSA) and feed-key certification. Wraps `jose` and Web Crypto; implements no primitives.

## Install

Not published yet. Inside the monorepo: `pnpm install` at the repo root.

## Usage

To be documented in M1.

## Security notes

No hand-written cryptographic primitives. Every path has known-answer test vectors and tamper tests.
