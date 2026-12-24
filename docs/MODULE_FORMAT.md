# FaberForge module format

This document is sufficient for an assistant to generate a compatible environment, module, or targeted module update.

## Package kinds

Every package is one JSON object.

### Environment

```json
{
  "format": "faberforge-environment",
  "version": 1,
  "id": "mill-board",
  "name": "Mill message board",
  "source": "mount = function (root, ctx) { ... }"
}
```

The environment is the protected visual foundation. Importing or updating a module must not change it. Replacing an environment is a separate owner action in the Library.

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
  render();
};
```

`ctx` provides:

- `ctx.params` current parameter values
- `ctx.assets` asset map from the package
- `ctx.onParams(callback)` called when a control changes
- `ctx.emit(type, payload)` sends a message to the Workshop

Allowed module events: `select`.

The module runs in a sandboxed iframe with `allow-scripts` only. It cannot read Workshop storage, the parent document, or the network.

Keep the module document background transparent. The protected environment is drawn in a separate iframe behind the module. Opaque module backgrounds hide that environment. While a module is shown, the module frame receives pointer input.

Compatible parameters are those whose `id` and `type` both stay the same. A changed type receives the new default.

## Targeted update rules

1. The update must be a valid `faberforge-module` with the same `id` as the module being replaced.
2. Compatible existing parameter values are kept when the parameter id and type still match.
3. New parameters receive their declared defaults.
4. Removed parameters are dropped.
5. The previous module version is retained for rollback.
6. The protected environment is not rewritten.

## Backup

A full backup uses `format: "faberforge-backup"` and `version: 1`, and contains environments, modules, current parameter values, and saved revisions.

A module export uses `format: "faberforge-module-export"` and includes the module package plus `configuration`, the current parameter values.
