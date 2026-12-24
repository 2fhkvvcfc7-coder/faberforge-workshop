# FaberForge Prototype Workshop

Standalone static workshop for importing, adjusting, testing, and preserving experimental modules.

Open `index.html` through any static file server. No backend, account, or paid service is required.

Use Full screen preview when an environment needs the mobile viewport. See `docs/MODULE_FORMAT.md` for script environments, application environments, and the module geometry interface.

See `docs/MODULE_FORMAT.md` for the package format.

Example packages:

- `examples/message-board.environment.json`
- `examples/combat-fan.module.json`
- `examples/combat-fan-update.module.json`

Acceptance checks:

```sh
node tests/acceptance.mjs
```
