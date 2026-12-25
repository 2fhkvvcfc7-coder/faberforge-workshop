# FaberForge environment and module format

This document is sufficient for an assistant to generate a compatible environment, application environment, module, or targeted module update.

The Workshop is static. Imported code runs in one sandboxed preview document. The host owns persistence. Imported code cannot read Workshop storage, the parent document, or the network. The stored environment package is kept separately from the running preview.

## Package kinds

Every package is one JSON object.

### Script environment, version 1

```json
{
  "format": "faberforge-environment",
  "version": 1,
  "id": "mill-board",
  "name": "Mill message board",
  "source": "mount = function (root, ctx) { ... }"
}
```

Version 1 remains supported. `source` assigns `mount(root, ctx)`.

### Application environment, version 2

```json
{
  "format": "faberforge-environment",
  "version": 2,
  "runtime": "application",
  "id": "example-application",
  "name": "Example application",
  "document": "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>@font-face{font-family:Example;src:url(data:font/ttf;base64,AA==)}</style></head><body><div id=\"root\"></div><script>/* bundled application */</script></body></html>"
}
```

`document` is one self-contained HTML document. Scripts, styles, fonts, and assets must be embedded in that document. Use `data:` URLs for fonts and images. Do not reference external URLs. Inside embedded CSS, write `<\/style` instead of a raw style end tag. Inside embedded script, write `<\/script` instead of a raw script end tag.

The environment is the protected visual foundation. Importing or updating a module must not change it. Replacing an environment is a separate owner action in the Library.

An application environment may publish state for modules:

```js
window.FaberForgeEnvironment.publish({
  composer: { x: 0, y: 640, width: 390, height: 120, expanded: false },
  perspective: "player"
});
```

Coordinates are CSS pixels relative to the environment iframe viewport.

The host also sends viewport metrics into the environment document as CSS variables:

- `--faberforge-safe-top`
- `--faberforge-safe-right`
- `--faberforge-safe-bottom`
- `--faberforge-safe-left`

Sandboxed frames cannot use persistent browser storage. The host supplies in-memory `localStorage` and `sessionStorage` for the lifetime of the mounted environment. The host remains responsible for saved revisions and backups.

### Module

```json
{
  "format": "faberforge-module",
  "version": 1,
  "id": "combat-fan",
  "name": "Combat card fan",
  "parameters": [
    {
      "id": "cardWidth",
      "label": "Card width",
      "type": "slider",
      "min": 40,
      "max": 180,
      "step": 1,
      "default": 86,
      "unit": "px"
    }
  ],
  "assets": {},
  "source": "mount = function (root, ctx) { ... }"
}
```

`id` is stable. A targeted update keeps the same `id` and replaces only that module.

## Parameter types

| type | required fields | control |
| --- | --- | --- |
| slider | min, max, step, default | range |
| toggle | default boolean | checkbox |
| number | default number | numeric input |
| color | default `#RRGGBB` | color input |
| select | options `[{value,label}]`, default | dropdown |

The Workshop builds controls from this manifest. A new parameter appears after import. The Workshop source does not need to change.

## Source contract

`source` must assign a function to `mount`:

```js
mount = function (root, ctx) {
  function render() {
    root.innerHTML = "";
    // draw using ctx.params
  }
  ctx.onParams(render);
  ctx.onEnvironment(function (environment) {
    // environment is the latest state published by the protected environment
  });
  render();
};
```

`ctx` provides:

- `ctx.params` current parameter values
- `ctx.assets` asset map from the package
- `ctx.environment` latest environment state, or `null`
- `ctx.viewport` latest preview viewport metrics, or `null`
- `ctx.onParams(callback)` called when a control changes
- `ctx.onEnvironment(callback)` called when the environment publishes state
- `ctx.emit(type, payload)` sends a message to the Workshop

Allowed module events: `select`.

The preview runs in one sandboxed iframe with `allow-scripts` and `allow-forms`. `allow-forms` lets scripted submit handlers run. It does not grant same-origin access to the Workshop host. The preview cannot read Workshop storage or the network. Form navigation remains blocked by `form-action 'none'`.

The host mounts the environment and the module in that single sandboxed preview document. The environment uses its own root. The module mounts into a separate overlay root. Module replacement remounts only that overlay when the preview is already running. A preview reset reconstructs the environment from the unchanged stored package.

Keep module backgrounds transparent where the environment must remain visible. Standard controls receive native pointer input: `button`, `a`, `input`, `select`, `textarea`, `[role='button']`, and `[data-faberforge-hit]`. Other module areas pass through to the environment, including scrolling and composer interaction.

Because the environment and module share the preview document, a module can disrupt the running document. It still cannot rewrite the stored environment package. Use Reset preview to reconstruct the environment from that package. Existing environment and module packages do not need a format change.

Compatible parameters are those whose `id` and `type` both stay the same. A changed type receives the new default.

## Frame policy

The preview frame uses this policy:

`default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'`

Embedded `data:` fonts and images are allowed. External network access is blocked.

## Preview

The Workshop preview can enter full screen. In that mode the environment iframe uses the available mobile viewport, including safe-area insets and visual viewport changes when the keyboard opens. Workshop controls do not reduce that viewport. A Workshop control remains available to leave full screen.

## Targeted update rules

1. The update must be a valid `faberforge-module` with the same `id` as the module being replaced.
2. Compatible existing parameter values are kept when the parameter id and type still match.
3. New parameters receive their declared defaults.
4. Removed parameters are dropped.
5. The previous module version is retained for rollback.
6. The protected environment is not rewritten.

## Backup

A full backup uses `format: "faberforge-backup"` and `version: 1`, and contains environments, modules, current parameter values, and saved revisions. Version 1 and version 2 environment packages may both appear in a backup.

A module export uses `format: "faberforge-module-export"` and includes the module package plus `configuration`, the current parameter values.
