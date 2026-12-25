# FaberForge environment and module format

This document is sufficient for an assistant to generate a compatible environment, application environment, module, or targeted module update.

The Workshop is static. Imported code runs in sandboxed iframes. The host owns persistence. Imported code cannot read Workshop storage, the parent document, or the network.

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

The module runs in a sandboxed iframe with `allow-scripts` and `allow-forms`. `allow-forms` lets scripted submit handlers run. It does not grant same-origin access. The module cannot read Workshop storage, the parent document, the environment document, or the network. Form navigation remains blocked by `form-action 'none'`.

Keep the module document background transparent. The protected environment is drawn in a separate iframe behind the module. Opaque module backgrounds hide that environment.

The module iframe stays fully visible and does not receive pointer input directly. The host builds a separate transparent hit layer from the module’s interactive elements: `button`, `a`, `input`, `select`, `textarea`, `[role='button']`, and `[data-faberforge-hit]`. Hit shapes follow CSS transforms and ancestor clipping. A noninteractive module remains visible, and its preview area passes through to the protected environment. Interactive hit shapes receive taps and forward them to the module. Other preview areas, including Chronicle scrolling and composer controls, pass through to the environment. Modules cannot modify the environment document.

This hit layer is a Workshop runtime contract. Existing module packages do not need to change.

Compatible parameters are those whose `id` and `type` both stay the same. A changed type receives the new default.

## Frame policy

Both frames use this policy:

`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'`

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
