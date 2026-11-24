# Contributing to Vision

## Build from source

Install Bun and the latest [Node.js LTS release](https://nodejs.org/en/download/). Then run the following commands from the repository root.

```sh
bun install
bun run package
```

The package is written to `dist/vision-theme-<version>.vsix`, using the version from `package.json`.

## Preview local changes

Open the repository in VS Code and press **F5** to launch an Extension Development Host. In that window, run **Preferences: Color Theme** and select a Vision theme.

## Refresh the README screenshots

On macOS, with the build dependencies and VS Code installed, run the screenshot script.

```sh
bun run screenshots
```

Playwright captures the TypeScript sample in a temporary VS Code window. Each run compares the rendered images with the files in `assets/previews/` and updates missing or changed previews. If VS Code is installed outside `/Applications`, set `VISION_VSCODE_APP` to the full path to its `.app` bundle.
