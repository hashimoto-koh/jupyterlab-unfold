# jupyterlab-unfold (fork)

> [!NOTE]
> This repository is a fork of [jupyterlab-contrib/jupyterlab-unfold](https://github.com/jupyterlab-contrib/jupyterlab-unfold).

An IDE-like file browser for JupyterLab.

## Differences from Upstream

The original upstream repository intentionally disables the display of `Last Modified` and `Created` date columns. This fork introduces the following enhancements:

1. **JupyterLab Standard Column Settings Support**
   - Reflects JupyterLab's standard File Browser settings (`Show file size column`, `Show last modified column`, and `Show date created column`) in the unfolded tree view.
   - Preserves a clean column ordering: `Name → Size → Modified → Created`.
2. **Enable Unfold Toggle Setting**
   - Adds an `Enable Unfold` (`enabled`) setting in Settings → Unfold File Tree Browser. When disabled, JupyterLab falls back to the standard File Browser without needing to uninstall the extension (requires reload).
3. **Smooth Tree Navigation & Synchronization**
   - Fixes race conditions and icon/tree desynchronization when opening and collapsing directories.
4. **Selection of the Current Document**
   - When JupyterLab's standard `Navigate to current folder` File Browser setting is enabled, switching tabs also selects the document in the tree, without moving the focus or changing the side panel.
5. **Open a Notebook Without a Kernel**
   - In the Unfold settings, set **Open Without Kernel Modifier** to `Alt`, `Ctrl`, `Shift`, `Meta`, `Ctrl+Alt`, or `Alt+Shift`. The default `None` disables the shortcut. Changes take effect immediately in the tree.
   - Hold exactly the selected keys and left-click a notebook to open it without starting a kernel or connecting to a running session. An already open notebook keeps its current connection.
   - The shortcut takes precedence over file selection on notebook rows. For example, assigning `Shift` replaces range selection for Shift-clicks on notebooks. To keep your usual `Ctrl`, `Shift`, or `Meta` selection gestures, choose a different shortcut or select `None`.
   - Keep the keys pressed until you release the mouse button. Releasing them early cancels the shortcut, even with single-click navigation enabled.
   - On macOS, `Ctrl` and `Ctrl+Alt` clicks open the context menu. Try `Alt` (Option) instead. On other platforms, choose a different combination if your desktop intercepts it.

Example for the Unfold settings JSON

```json
{
  "openWithoutKernelModifier": "Alt"
}
```

## Requirements

- JupyterLab >= 4.0.0,<5.0 (tested on JupyterLab 4.6.7)
- **Open Without Kernel Modifier** uses the standard `Notebook` factory and the kernel preferences supported in JupyterLab 4.6.7. Earlier 4.x versions may ignore these preferences and start or reuse a kernel. The shortcut bypasses custom `handleOpenFile` handlers. If the factory is unavailable, the shortcut does nothing.

## Install

To install this fork directly from GitHub, execute:

```bash
python -m pip install --upgrade "git+https://github.com/hashimoto-koh/jupyterlab-unfold.git@v0.3.4+3"
```

Node.js is required to build the extension.

This fork uses `<upstream version>+<fork version>`. To install the latest changes, omit `@v0.3.4+3`.

Version `0.3.4+3` fixes **Open Without Kernel Modifier** so that dragging or releasing a modifier early cancels the shortcut. It also preserves the current folder when navigation to the active document is disabled and restores standard Ctrl-click behavior on macOS.

## Uninstall

To remove the extension, execute:

```bash
pip uninstall jupyterlab-unfold
```

## Contributing

### Development install

Note: You will need NodeJS to build the extension package.

The `jlpm` command is JupyterLab's pinned version of
[yarn](https://yarnpkg.com/) that is installed with JupyterLab. You may use
`yarn` or `npm` in lieu of `jlpm` below.

```bash
# Clone the repo to your local environment
# Change directory to the jupyterlab-unfold directory
# Install package in development mode
pip install -e .
# Link your development version of the extension with JupyterLab
jupyter labextension develop . --overwrite
# Rebuild extension Typescript source after making changes
jlpm run build
```

You can watch the source directory and run JupyterLab at the same time in different terminals to watch for changes in the extension's source and automatically rebuild the extension.

```bash
# Watch the source directory in one terminal, automatically rebuilding when needed
jlpm run watch
# Run JupyterLab in another terminal
jupyter lab
```

With the watch command running, every saved change will immediately be built locally and available in your running JupyterLab. Refresh JupyterLab to load the change in your browser (you may need to wait several seconds for the extension to be rebuilt).

By default, the `jlpm run build` command generates the source maps for this extension to make it easier to debug using the browser dev tools. To also generate source maps for the JupyterLab core extensions, you can run the following command:

```bash
jupyter lab build --minimize=False
```

### Development uninstall

```bash
pip uninstall jupyterlab-unfold
```

In development mode, you will also need to remove the symlink created by `jupyter labextension develop`
command. To find its location, you can run `jupyter labextension list` to figure out where the `labextensions`
folder is located. Then you can remove the symlink named `jupyterlab-unfold` within that folder.

## Acknowledgement

This extension was inspired from https://github.com/youngthejames/jupyterlab_filetree, but the code reuses the core-JupyterLab filebrowser and replaces it by default.
