# @agent-registry/tools-keys

Offline key-ceremony CLI. The **root private key never leaves the founder's machine**; it is stored as
a passphrase-encrypted JWE (`PBES2-HS512+A256KW`, 600 000 PBKDF2-SHA512 iterations, `A256GCM`).

```sh
node tools/keys/src/cli.ts <command> [options]      # Node ≥ 22.18 runs the TypeScript directly
```

| Command                                                                        | Purpose                                                                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `root:generate --out <dir>`                                                    | Create `root.private.jwe` (0600) + `root.public.json`. Refuses to overwrite.                                   |
| `feed:generate --out <dir>`                                                    | Create a feed signing key pair (private → Workers secret `FEED_SIGNING_KEY`).                                  |
| `feed:certify --root … --feed-public … --out … [--days 90] [--not-before ISO]` | Root-sign a certification (max 400 days).                                                                      |
| `cert:verify --root-public … --cert … [--at ISO]`                              | Check a certification.                                                                                         |
| `revoke --root … --kid … [--kid …] --out …`                                    | Root-signed feed-key revocation list (for key compromise).                                                     |
| `log:verify --records … --checkpoint … --jwks … --root-public …`               | Verify an exported transparency log end to end: root → JWKS certification → checkpoint signature → hash chain. |
| `dev:setup [--dev-vars apps/registry-api/.dev.vars]`                           | Throwaway DEV root/feed keys for local development.                                                            |

The passphrase is prompted without echo, or read from `ROOT_KEY_PASSPHRASE` (for scripted tests only).

## Security notes

- Files containing private keys are written with mode `0600` and never overwritten.
- Root key files protected by fewer than 100 000 iterations are refused.
- Error output never includes key material; unexpected errors are reported without details.
- The full ceremony (offline machine, backups, what to upload where) is in `docs/MANUAL_STEPS.md`.
