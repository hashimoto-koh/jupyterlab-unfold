/* eslint-disable @typescript-eslint/ban-ts-comment */

import { IDragEvent } from '@lumino/dragdrop';

import { ArrayExt, toArray } from '@lumino/algorithm';

import { ElementExt, Platform } from '@lumino/domutils';

import { PromiseDelegate, ReadonlyJSONObject } from '@lumino/coreutils';

import { Message, MessageLoop } from '@lumino/messaging';

import { Signal } from '@lumino/signaling';

import { Widget } from '@lumino/widgets';

import { DOMUtils, showErrorMessage } from '@jupyterlab/apputils';

import { JupyterFrontEnd } from '@jupyterlab/application';

import { Contents } from '@jupyterlab/services';

import { DocumentRegistry } from '@jupyterlab/docregistry';

import { renameFile } from '@jupyterlab/docmanager';

import { PathExt, IChangedArgs } from '@jupyterlab/coreutils';

import {
  DirListing,
  FileBrowser,
  FilterFileBrowserModel
} from '@jupyterlab/filebrowser';

import { ITranslator } from '@jupyterlab/translation';

import { LabIcon, folderIcon } from '@jupyterlab/ui-components';

import { IStateDB } from '@jupyterlab/statedb';

// @ts-ignore
import folderOpenSvgstr from '../style/icons/folder-open.svg';

/**
 * The class name added to drop targets.
 */
const DROP_TARGET_CLASS = 'jp-mod-dropTarget';

/**
 * The class name added to the items.
 */
const ITEM_CLASS = 'jp-DirListing-item';

/**
 * The class name added to the vertical bars showing the depth of an item.
 */
const VBAR_CLASS = 'jp-DirListing-vbar';

/**
 * The mime type for a contents drag object.
 */
const CONTENTS_MIME = 'application/x-jupyter-icontents';

/**
 * The maximum number of directories fetched at the same time.
 */
const MAX_REQUESTS = 6;

export const folderOpenIcon = new LabIcon({
  name: 'ui-components:folder-open',
  svgstr: folderOpenSvgstr
});

/**
 * Whether a click is meant to change the selection.
 */
function hasModifier(event: MouseEvent): boolean {
  return event.ctrlKey || event.shiftKey || event.altKey || event.metaKey;
}

/**
 * The namespace for the `FileTreeBrowser` class statics.
 */
export namespace FileTreeBrowser {
  /**
   * An options object for initializing a file tree browser widget.
   */
  export interface IOptions extends FileBrowser.IOptions {
    /**
     * A file browser model instance.
     */
    model: FilterFileTreeBrowserModel;

    /**
     * The JupyterFrontEnd app.
     */
    app: JupyterFrontEnd;
  }
}

/**
 * The namespace for the `DirTreeListing` class statics.
 */
export namespace DirTreeListing {
  export type OpenWithoutKernelModifier =
    | 'None'
    | 'Alt'
    | 'Ctrl'
    | 'Shift'
    | 'Meta'
    | 'Ctrl+Alt'
    | 'Alt+Shift';

  /**
   * An options object for initializing a file tree listing widget.
   */
  export interface IOptions extends DirListing.IOptions {
    /**
     * A file browser model instance.
     */
    model: FilterFileTreeBrowserModel;
  }
}

/**
 * The namespace for the `FileTreeBrowser` class statics.
 */
export namespace FileTreeBrowser {
  /**
   * An options object for initializing a file tree browser widget.
   */
  export interface IOptions extends FileBrowser.IOptions {
    /**
     * A file browser model instance.
     */
    model: FilterFileTreeBrowserModel;
  }
}

/**
 * A filetree renderer.
 */
export class FileTreeRenderer extends DirListing.Renderer {
  constructor(
    model: FilterFileTreeBrowserModel,
    private readonly onDragStart?: () => void
  ) {
    super();

    this.model = model;
  }

  createDragImage(
    ...args: Parameters<DirListing.Renderer['createDragImage']>
  ): HTMLElement {
    this.onDragStart?.();
    return super.createDragImage(...args);
  }

  /**
   * Create the DOM node for a dir listing.
   */
  createNode(): HTMLElement {
    const node = super.createNode();
    // We don't want any header
    DOMUtils.findElement(node, 'jp-DirListing-header')?.remove();
    return node;
  }

  populateHeaderNode(
    node: HTMLElement,
    translator?: ITranslator,
    hiddenColumns?: Set<DirListing.ToggleableColumn>
  ): void {
    // No-op we don't want any header
  }

  handleHeaderClick(
    node: HTMLElement,
    event: MouseEvent
  ): DirListing.ISortState | null {
    return null;
  }

  updateItemNode(
    node: HTMLElement,
    model: Contents.IModel,
    fileType?: DocumentRegistry.IFileType,
    translator?: ITranslator,
    hiddenColumns?: Set<DirListing.ToggleableColumn>,
    selected?: boolean,
    ...args: any[]
  ): void {
    let customFileType = fileType;
    let isOpenDir = false;
    if (model.type === 'directory') {
      isOpenDir = this.model.isOpen(model.path);
      if (fileType) {
        customFileType = {
          ...fileType,
          icon: isOpenDir ? folderOpenIcon : folderIcon
        };
      }
    }

    (super.updateItemNode as any)(
      node,
      model,
      customFileType,
      translator,
      hiddenColumns,
      selected,
      ...args
    );

    // The base class does not update the icon if nothing else changes.
    const icon = isOpenDir ? folderOpenIcon : folderIcon;
    if (model.type !== 'directory') {
      this._directoryIcons.delete(node);
    } else if (this._directoryIcons.get(node) !== icon) {
      this._directoryIcons.set(node, icon);
      requestAnimationFrame(() => {
        const iconContainer = DOMUtils.findElement(
          node,
          'jp-DirListing-itemIcon'
        );
        if (iconContainer) {
          icon.element({
            container: iconContainer,
            className: 'jp-DirListing-itemIcon',
            stylesheet: 'listing'
          });
        }
      });
    }

    // Add or remove vbars to match the depth
    const depth = model.path.split('/').length - 1;
    let count = 0;
    while (node.children[count]?.classList.contains(VBAR_CLASS)) {
      count++;
    }
    for (; count > depth; count--) {
      node.removeChild(node.children[0]);
    }
    for (; count < depth; count++) {
      const vbar = document.createElement('div');
      vbar.classList.add(VBAR_CLASS);
      node.insertBefore(vbar, node.firstChild);
    }

    // Reorder columns to ensure: Name -> Size -> Modified -> Created
    const nameColumn =
      DOMUtils.findElement(node, 'jp-DirListing-itemName') ||
      DOMUtils.findElement(node, 'jp-DirListing-itemText');
    const fileSize = DOMUtils.findElement(node, 'jp-DirListing-itemFileSize');
    const modified = DOMUtils.findElement(node, 'jp-DirListing-itemModified');
    const created = DOMUtils.findElement(node, 'jp-DirListing-itemCreated');

    let previous = nameColumn;
    for (const column of [fileSize, modified, created]) {
      if (previous && column?.parentElement === node) {
        if (previous.nextElementSibling !== column) {
          previous.insertAdjacentElement('afterend', column);
        }
        previous = column;
      }
    }
  }

  private _directoryIcons = new WeakMap<HTMLElement, LabIcon>();
  private model: FilterFileTreeBrowserModel;
}

/**
 * A widget which hosts a filetree.
 */
// @ts-ignore: _onPathChanged is private upstream, need to change this
export class DirTreeListing extends DirListing {
  constructor(options: DirTreeListing.IOptions) {
    super({
      ...options,
      // DirListing requests the image when a drag actually starts, even
      // when the first drop target is outside this listing.
      renderer: new FileTreeRenderer(options.model, () => {
        this._pendingNotebookPath = undefined;
      })
    });
  }

  setColumnVisibility(
    name: DirListing.ToggleableColumn,
    visible: boolean
  ): void {
    super.setColumnVisibility(name, visible);
    this.update();
  }

  /**
   * Update the setting to sort notebooks above files.
   */
  setNotebooksFirstSorting(isEnabled: boolean): void {
    super.setNotebooksFirstSorting(isEnabled);
    this.model.setSortOptions({ notebooksFirst: isEnabled });
  }

  /**
   * Update the setting to sort file names naturally, e.g. file2 before file10.
   */
  setSortFileNamesNaturally(isEnabled: boolean): void {
    super.setSortFileNamesNaturally(isEnabled);
    this.model.setSortOptions({ naturally: isEnabled });
  }

  /**
   * A handler invoked on an `'update-request'` message.
   */
  protected onUpdateRequest(msg: Message): void {
    const lostFocus = this._matchNodes();
    super.onUpdateRequest(msg);
    this._nodePaths = Array.from(this.sortedItems(), item => item.path);
    if (lostFocus) {
      // @ts-ignore
      this._focusItem(this._focusIndex);
    }
  }

  /**
   * Insert and remove nodes so that each item keeps its node.
   *
   * The base class assigns the nodes by index: all the items below an opened
   * directory would be rendered again.
   *
   * @returns Whether the focused node was removed.
   */
  private _matchNodes(): boolean {
    // @ts-ignore
    const nodes: HTMLElement[] = this._items;
    if (nodes.length === 0 || nodes.length !== this._nodePaths.length) {
      return false;
    }

    const items = Array.from(this.sortedItems());
    const oldIndices = new Map(this._nodePaths.map((path, i) => [path, i]));
    const kept = items.map(item => oldIndices.get(item.path));
    const keptIndices = kept.filter((i): i is number => i !== undefined);
    if (keptIndices.some((index, i) => i > 0 && index < keptIndices[i - 1])) {
      // Moving nodes would remove the focus from the name editor: let the base
      // class handle a new order.
      return false;
    }

    const isKept = new Set(keptIndices);
    const removed = nodes.filter((_, i) => !isKept.has(i));
    const lostFocus = removed.some(node =>
      node.contains(document.activeElement)
    );
    removed.forEach(node => node.remove());

    const content = this.contentNode;
    let next = content.firstChild;
    const newNodes = kept.map(index => {
      if (index !== undefined) {
        next = nodes[index].nextSibling;
        return nodes[index];
      }
      const node = this.renderer.createItemNode(
        // @ts-ignore
        this._hiddenColumns,
        // @ts-ignore
        this._columnSizes
      );
      node.classList.add(ITEM_CLASS);
      content.insertBefore(node, next);
      return node;
    });
    nodes.splice(0, nodes.length, ...newNodes);

    // The focus stays on the same item.
    // @ts-ignore
    const focusIndex = this._indexOfPath(this._focusPath);
    if (focusIndex !== -1) {
      // @ts-ignore
      this._focusIndex = focusIndex;
    }
    return lostFocus;
  }

  private _nodePaths: string[] = [];

  set singleClickToUnfold(value: boolean) {
    this._singleClickToUnfold = value;
  }

  openWithoutKernelModifier: DirTreeListing.OpenWithoutKernelModifier = 'None';

  private _dummyHeader = document.createElement('div');

  get headerNode(): HTMLElement {
    return this._dummyHeader;
  }

  sort(state: DirListing.ISortState): void {
    // @ts-ignore
    this._sortedItems = toArray(this.model.items());
    // @ts-ignore
    this._sortState = state;
    this.update();
  }

  get model(): FilterFileTreeBrowserModel {
    // @ts-ignore
    return this._model;
  }

  /**
   * Rename the selected item.
   *
   * The base class builds the paths from the current path of the model, which
   * is not always the parent directory of the item in a tree. Report the parent
   * directory as the current path until the rename is done.
   */
  async rename(): Promise<string> {
    const item = this._itemToRename();
    if (!item) {
      return super.rename();
    }

    const parent = PathExt.dirname(item.path) || this.model.rootPath;
    const name = await this.model.withPath(parent, () => super.rename());

    // The base class moves the focus to the first item with that name, which
    // may be in another directory.
    const path = PathExt.join(parent, name);
    // @ts-ignore
    const items: Contents.IModel[] = this._sortedItems;
    // @ts-ignore
    const focused = items[this._focusIndex];
    if (
      !this.isDisposed &&
      this.selection[path] &&
      focused?.name === name &&
      focused.path !== path
    ) {
      // @ts-ignore
      this._focusItem(this._indexOfPath(path));
    }
    return name;
  }

  /**
   * The item that the base class renames: the focused item if it is selected,
   * the last selected item otherwise.
   */
  private _itemToRename(): Contents.IModel | undefined {
    // @ts-ignore
    const items: Contents.IModel[] = this._sortedItems;
    // @ts-ignore
    const focused = items[this._focusIndex];
    if (focused && this.selection[focused.path]) {
      return focused;
    }
    const path = Object.keys(this.selection).pop();
    return items.find(item => item.path === path);
  }

  /**
   * Whether the name of an item is being edited.
   */
  get isRenaming(): boolean {
    // @ts-ignore
    return this._editNode.parentNode !== null;
  }

  /**
   * Whether an item is in the list.
   */
  hasItem(path: string): boolean {
    return this._indexOfPath(path) !== -1;
  }

  /**
   * Select an item and make it visible, without moving the focus.
   *
   * @param path - The path of the item. Nothing happens if it is not in the
   * list, and the selection does not change if it already includes the item.
   */
  selectItemByPath(path: string): void {
    const index = this._indexOfPath(path);
    if (index === -1) {
      return;
    }
    if (!this.selection[path]) {
      // @ts-ignore
      this._selectItem(index, false, false);
    }
    this._scrollToPath(path);
  }

  /**
   * A message handler invoked on an `'after-show'` message.
   */
  protected onAfterShow(msg: Message): void {
    super.onAfterShow(msg);
    if (this._pendingScroll !== null) {
      this._scrollToPath(this._pendingScroll);
    }
  }

  private _scrollToPath(path: string): void {
    // A hidden widget cannot scroll: wait until it is shown.
    this._pendingScroll = this.isVisible ? null : path;
    if (!this.isVisible) {
      return;
    }
    MessageLoop.sendMessage(this, Widget.Msg.UpdateRequest);
    // @ts-ignore
    const node = this._items[this._indexOfPath(path)];
    if (node) {
      ElementExt.scrollIntoViewIfNeeded(this.contentNode, node);
    }
  }

  private _pendingScroll: string | null = null;

  private _indexOfPath(path: string): number {
    // @ts-ignore
    const items: Contents.IModel[] = this._sortedItems;
    return ArrayExt.findFirstIndex(items, item => item.path === path);
  }

  /**
   * Select an item by name.
   *
   * Several items can have the same name in a tree: look in the current
   * directory first, and let the base class search the whole tree otherwise.
   */
  async _selectItemByName(
    name: string,
    focus = false,
    force = false
  ): Promise<void> {
    const path = PathExt.join(this.model.path, name);
    if (!force && this.selection[path]) {
      return;
    }

    // Make sure the file is available.
    await this.model.refresh();
    if (this.isDisposed) {
      throw new Error('File browser is disposed.');
    }

    const index = this._indexOfPath(path);
    if (index === -1) {
      // @ts-ignore
      return super._selectItemByName(name, focus, force);
    }
    // @ts-ignore
    this._selectItem(index, false, focus);
    MessageLoop.sendMessage(this, Widget.Msg.UpdateRequest);
    // @ts-ignore
    ElementExt.scrollIntoViewIfNeeded(this.contentNode, this._items[index]);
  }

  private _matchesOpenShortcut(event: MouseEvent): boolean {
    if (
      event.button !== 0 ||
      (Platform.IS_MAC && event.ctrlKey) ||
      !this.openWithoutKernelModifier ||
      this.openWithoutKernelModifier === 'None'
    ) {
      return false;
    }
    const keys = [
      event.ctrlKey && 'Ctrl',
      event.altKey && 'Alt',
      event.shiftKey && 'Shift',
      event.metaKey && 'Meta'
    ];
    return keys.filter(Boolean).join('+') === this.openWithoutKernelModifier;
  }

  protected handleFileSelect(event: MouseEvent): void {
    // DirListing selects on mousedown. Skip only selection so a drag can
    // still start, and wait for a click on the same notebook before opening.
    if (this._matchesOpenShortcut(event)) {
      const entry = this.modelForClick(event);
      if (entry?.type === 'notebook') {
        this._pendingNotebookPath = entry.path;
        return;
      }
    }
    super.handleFileSelect(event);
  }

  private _eventClick(event: MouseEvent): void {
    const entry = this.modelForClick(event);
    const pendingPath = this._pendingNotebookPath;
    this._pendingNotebookPath = undefined;

    if (pendingPath !== undefined) {
      // Releasing a modifier cancels the shortcut. Do not let single-click
      // navigation turn it into a normal open that could start a kernel.
      event.preventDefault();
      event.stopPropagation();
      if (
        entry?.type === 'notebook' &&
        entry.path === pendingPath &&
        this._matchesOpenShortcut(event) &&
        event.detail < 2
      ) {
        this.handleOpen(entry, true);
      }
      return;
    }

    if (
      entry?.type === 'directory' &&
      this._singleClickToUnfold &&
      event.button === 0 &&
      !hasModifier(event)
    ) {
      event.preventDefault();
      event.stopPropagation();
      void this._toggle(entry.path);
      return;
    }
    super.handleEvent(event);
  }

  private async _eventDblClick(event: MouseEvent): Promise<void> {
    const entry = this.modelForClick(event);

    if (entry?.type === 'directory' && !hasModifier(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (!this._singleClickToUnfold) {
        await this._toggle(entry.path);
      }
    } else {
      super.handleEvent(event);
    }
  }

  private async _toggle(path: string): Promise<void> {
    try {
      await this.model.toggle(path);
    } catch (error) {
      void showErrorMessage(
        // @ts-ignore
        this._trans._p('showErrorMessage', 'Open directory'),
        error as Error
      );
    }
  }

  protected handleOpen(item: Contents.IModel, withoutKernel = false): void {
    if (item.type === 'directory') {
      this._emitItemOpened(item);
      void this._toggle(item.path);
    } else if (item.type === 'notebook' && withoutKernel) {
      // Match JupyterLab's Open With → Notebook (no kernel) for this path only.
      const widget = this.model.manager.openOrReveal(
        item.path,
        'Notebook',
        undefined,
        undefined,
        {
          shouldStart: false,
          shouldReuse: false
        }
      );
      if (widget) {
        this._emitItemOpened(item);
      }
    } else {
      super.handleOpen(item);
    }
  }

  private _emitItemOpened(item: Contents.IModel): void {
    // @ts-ignore
    this._onItemOpened.emit(item);
  }

  _onPathChanged(): void {
    // It's a no-op to overwrite the base class behavior
    // We don't want to deselect everything when the path changes
  }

  private _eventDragEnter(event: IDragEvent): void {
    if (event.mimeData.hasData(CONTENTS_MIME)) {
      // @ts-ignore
      const index = this._hitTestNodes(this._items, event);

      let target: HTMLElement;
      if (index !== -1) {
        // @ts-ignore
        target = this._items[index];
      } else {
        target = event.target as HTMLElement;
      }
      target.classList.add(DROP_TARGET_CLASS);
      event.preventDefault();
      event.stopPropagation();
    }
  }

  private _eventDragOver(event: IDragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    event.dropAction = event.proposedAction;

    const dropTarget = DOMUtils.findElement(this.node, DROP_TARGET_CLASS);
    if (dropTarget) {
      dropTarget.classList.remove(DROP_TARGET_CLASS);
    }

    // @ts-ignore
    const index = this._hitTestNodes(this._items, event);

    let target: HTMLElement;
    if (index !== -1) {
      // @ts-ignore
      target = this._items[index];
    } else {
      target = event.target as HTMLElement;
    }
    target.classList.add(DROP_TARGET_CLASS);
  }

  private _eventDrop(event: IDragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    // @ts-ignore
    clearTimeout(this._selectTimer);
    if (event.proposedAction === 'none') {
      event.dropAction = 'none';
      return;
    }
    if (!event.mimeData.hasData(CONTENTS_MIME)) {
      return;
    }

    let target = event.target as HTMLElement;
    while (target && target.parentElement) {
      if (target.classList.contains(DROP_TARGET_CLASS)) {
        target.classList.remove(DROP_TARGET_CLASS);
        break;
      }
      target = target.parentElement;
    }

    // Get the path based on the target node.
    // @ts-ignore
    const index = ArrayExt.firstIndexOf(this._items, target);
    let newDir: string;

    if (index !== -1) {
      const item = toArray(this.model.items())[index];

      if (item.type === 'directory') {
        newDir = item.path;
      } else {
        newDir = PathExt.dirname(item.path);
      }
    } else {
      newDir = '';
    }

    // @ts-ignore
    const manager = this._manager;

    // Handle the items.
    const promises: Promise<Contents.IModel | null>[] = [];
    const paths = event.mimeData.getData(CONTENTS_MIME) as string[];

    if (event.ctrlKey && event.proposedAction === 'move') {
      event.dropAction = 'copy';
    } else {
      event.dropAction = event.proposedAction;
    }
    for (const path of paths) {
      const localPath = manager.services.contents.localPath(path);
      const name = PathExt.basename(localPath);
      const newPath = PathExt.join(newDir, name);
      // Skip files that are not moving.
      if (newPath === path) {
        continue;
      }
      // Skip directories dropped on themselves or on their content.
      if (newDir === path || newDir.startsWith(path + '/')) {
        continue;
      }

      if (event.dropAction === 'copy') {
        promises.push(manager.copy(path, newDir));
      } else {
        promises.push(renameFile(manager, path, newPath));
      }
    }
    Promise.all(promises).catch(error => {
      void showErrorMessage(
        // @ts-ignore
        this._trans._p('showErrorMessage', 'Error while copying/moving files'),
        error
      );
    });
  }

  /**
   * Handle 'mousedown' event
   *
   * Note: This allow to change the path to the root and clear selection when the user
   * is clicking on an empty space.
   */
  private _eventMouseDown(event: MouseEvent): void {
    if (this._pendingNotebookPath !== undefined) {
      return;
    }
    if (
      event.button === 2 ||
      (event.button === 0 && Platform.IS_MAC && event.ctrlKey)
    ) {
      // The context menu commands (paste, new file...) use the current path.
      this._setPathFromContextMenu(event);
      return;
    }

    if (event.button !== 0) {
      return;
    }

    const entry = this.modelForClick(event);

    if (entry) {
      if (entry.type === 'directory') {
        const isCurrentlyOpen = this.model.isOpen(entry.path);
        if (
          isCurrentlyOpen &&
          this._singleClickToUnfold &&
          !hasModifier(event)
        ) {
          const parent = PathExt.dirname(entry.path);
          this.model.path = parent ? '/' + parent : this.model.rootPath;
        } else {
          this.model.path = '/' + entry.path;
        }
      } else {
        const parent = PathExt.dirname(entry.path);
        this.model.path = parent ? '/' + parent : this.model.rootPath;
      }
    } else {
      // TODO Upstream this logic to JupyterLab (clearing selection when clicking the empty space)?
      this.clearSelectedItems();
      this.update();

      this.model.path = this.model.rootPath;
    }
  }

  private _setPathFromContextMenu(event: MouseEvent): void {
    const entry = this.modelForClick(event);
    const directory =
      entry?.type === 'directory'
        ? entry.path
        : PathExt.dirname(entry?.path ?? '');
    this.model.path = directory ? '/' + directory : this.model.rootPath;
  }

  private _hitTestNodes(nodes: HTMLElement[], event: MouseEvent): number {
    return ArrayExt.findFirstIndex(
      nodes,
      node =>
        ElementExt.hitTest(node, event.clientX, event.clientY) ||
        event.target === node
    );
  }

  handleEvent(event: Event): void {
    // The base class skips handleFileSelect on empty space and in the editor.
    // It captures mouseup on document, including releases outside the tree.
    if (event.type === 'mousedown') {
      this._pendingNotebookPath = undefined;
    } else if (
      event.type === 'mouseup' &&
      this._pendingNotebookPath !== undefined
    ) {
      const released = this.node.contains(event.target as Node)
        ? this.modelForClick(event as MouseEvent)
        : undefined;
      if (released?.path !== this._pendingNotebookPath) {
        this._pendingNotebookPath = undefined;
      }
    }

    // @ts-ignore
    if (event.target === this._editNode) {
      // Editing a name must not open, close nor select anything. The base class
      // opens the item on a double click, which should only select a word.
      if (event.type !== 'dblclick') {
        super.handleEvent(event);
      }
      return;
    }

    switch (event.type) {
      case 'click':
        this._eventClick(event as MouseEvent);
        break;
      case 'dblclick':
        this._eventDblClick(event as MouseEvent);
        break;
      case 'lm-dragenter':
        this._pendingNotebookPath = undefined;
        this._eventDragEnter(event as IDragEvent);
        break;
      case 'lm-dragover':
        this._eventDragOver(event as IDragEvent);
        break;
      case 'lm-drop':
        this._eventDrop(event as IDragEvent);
        break;
      case 'mousedown':
        super.handleEvent(event);
        this._eventMouseDown(event as MouseEvent);
        break;
      default:
        super.handleEvent(event);
        break;
    }
  }

  private _singleClickToUnfold = true;
  private _pendingNotebookPath: string | undefined;
}

/**
 * Filetree browser model with optional filter on element.
 */
export class FilterFileTreeBrowserModel extends FilterFileBrowserModel {
  constructor(options: FilterFileBrowserModel.IOptions) {
    super(options);

    this.contentManager = this.manager.services.contents;

    this._savedState = options.state || null;

    this._path = this.rootPath;
  }

  get path(): string {
    return this._pinnedPath ? this._pinnedPath.path : this._path;
  }

  set path(value: string) {
    let needsToEmit = false;

    if (this._path !== value) {
      needsToEmit = true;
    }

    const oldValue = this._path;
    this._path = value;

    if (needsToEmit) {
      const pathChanged = this.pathChanged as Signal<
        this,
        IChangedArgs<string>
      >;

      pathChanged.emit({
        name: 'path',
        oldValue,
        newValue: this._path
      });
    }
  }

  /**
   * Report a given path as the current path until an operation is done.
   *
   * @param path - The path to report.
   * @param operation - The operation to run.
   *
   * @returns The result of the operation.
   *
   * #### Notes
   * Changes of the current path in the meantime are effective afterwards.
   */
  async withPath<T>(path: string, operation: () => Promise<T>): Promise<T> {
    const pinnedPath = { path };
    this._pinnedPath = pinnedPath;
    try {
      return await operation();
    } finally {
      // Another operation may have started in the meantime.
      if (this._pinnedPath === pinnedPath) {
        this._pinnedPath = null;
      }
    }
  }

  /**
   * Force a refresh of the directory contents.
   */
  async refresh(): Promise<void> {
    if (this._skipFetch) {
      this._updateItems();
      return;
    }
    if (!this._isPolling) {
      // The base class starts the automatic refresh with the first one.
      this._isPolling = true;
      await super.refresh();
      return;
    }
    await this._refreshAll();
  }

  /**
   * Upload a file.
   *
   * @param file - The file to upload.
   * @param path - The destination directory; defaults to the current one.
   */
  async upload(file: File, path = this.path): Promise<Contents.IModel> {
    // The base class considers that the current directory is the root.
    const directory = this._directoryKey(path);
    return super.upload(
      file,
      directory === this._rootKey ? undefined : directory
    );
  }

  /**
   * Set the filter of the items.
   */
  setFilter(filter: Parameters<FilterFileBrowserModel['setFilter']>[0]): void {
    this._withoutFetch(() => super.setFilter(filter));
  }

  /**
   * Set the inclusion of hidden files.
   */
  showHiddenFiles(value: boolean): void {
    this._withoutFetch(() => super.showHiddenFiles(value));
  }

  /**
   * Open a directory and its parents.
   *
   * @param path - The path to the directory. The whole tree is refreshed if it
   * is `'.'`.
   *
   * @returns A promise that resolves when the items are up to date.
   *
   * #### Notes
   * The directory becomes the current one, unless it does not exist.
   */
  async cd(path = '.'): Promise<void> {
    if (path === '.') {
      return this._refreshAll();
    }
    const navigation = ++this._lastNavigation;
    const directory = this._directoryKey(path);
    const isRoot = directory === this._rootKey;

    let parent = this._rootKey;
    for (const child of isRoot ? [] : this._parents(directory)) {
      if (!this._hasDirectory(parent, child)) {
        // It may be missing because it is new.
        await this._fetchDirectory(parent);
        if (!this._hasDirectory(parent, child)) {
          break;
        }
      }
      this.openState[child] = true;
      parent = child;
    }
    try {
      await this._fetchOpenDirectories(parent, true);
      // Ignore a slow navigation if there is a more recent one.
      if (parent === directory && navigation === this._lastNavigation) {
        this.path = isRoot ? this.rootPath : '/' + directory;
      }
    } catch (error) {
      if (!this._children.has(parent)) {
        delete this.openState[parent];
      }
      throw error;
    } finally {
      this._updateItems();
    }
  }

  /**
   * A promise that resolves when the model is first restored.
   */
  get restored(): Promise<void> {
    return this._isRestored.promise;
  }

  /**
   * Restore the state of the file browser.
   *
   * @param id - The unique ID that is used to construct a state database key.
   *
   * @param populate - If `false`, the restoration ID will be set but the file
   * browser state will not be fetched from the state database.
   *
   * @returns A promise when restoration is complete.
   *
   * #### Notes
   * This function will only restore the model *once*. If it is called multiple
   * times, all subsequent invocations are no-ops.
   */
  async restore(id: string, populate = true): Promise<void> {
    const { manager } = this;
    const key = `file-browser-${id}:openState`;
    const state = this._savedState;
    const restored = !!this._stateKey;

    if (restored) {
      return;
    }

    // Set the file browser key for state database fetch/save.
    this._stateKey = key;

    try {
      if (populate && state) {
        await manager.services.ready;

        const value = (await state.fetch(key)) as
          | ReadonlyJSONObject
          | undefined;
        const saved = Object.entries(value?.openState ?? {})
          .filter(([path, isOpen]) => isOpen && path && path !== '.')
          .map(([path]) => this._directoryKey(path));
        this._savedOpenState = JSON.stringify(saved.sort());
        saved.forEach(path => (this.openState[path] = true));
        await this._refreshAll();
      }
    } catch (error) {
      console.warn('Failed to restore the file browser', error);
    } finally {
      this._canSave = true;
      this._isRestored.resolve(undefined);
    }
  }

  private _normalizePath(path: string): string {
    return path.replace(/^\/+/, '');
  }

  /**
   * The key of a directory: its path, including the name of the drive.
   */
  private _directoryKey(path: string): string {
    const key = this._normalizePath(path);
    return key.startsWith(this.rootPath) ? key : this.rootPath + key;
  }

  private get _rootKey(): string {
    return this.rootPath;
  }

  /**
   * The keys of the directories leading to a directory, itself included and
   * the root directory excluded.
   */
  private _parents(directory: string): string[] {
    const parts = directory.slice(this._rootKey.length).split('/');
    return parts.map((_, i) => this._rootKey + parts.slice(0, i + 1).join('/'));
  }

  /**
   * Open/close directories to discover/hide a given path.
   *
   * @param pathToToggle - The path to discover/hide.
   */
  async toggle(pathToToggle = this.rootPath): Promise<void> {
    const directory = this._directoryKey(pathToToggle);
    if (directory === this._rootKey) {
      return this._refreshAll();
    }

    if (this.isOpen(directory)) {
      delete this.openState[directory];
      this._updateItems();
      return;
    }

    // Show what is known, and update it afterwards.
    const isKnown = this._children.has(directory);
    this.openState[directory] = true;
    this._updateItems();
    try {
      await this._fetchOpenDirectories(directory);
    } catch (error) {
      if (!isKnown) {
        delete this.openState[directory];
        throw error;
      }
      this._onFetchError(directory, error);
    } finally {
      this._updateItems();
    }
  }

  /**
   * Check whether a directory path is opened or not.
   *
   * @param path - The given path
   *
   * @returns Whether the directory is opened or not.
   *
   */
  isOpen(path: string): boolean {
    const directory = this._directoryKey(path);
    return directory === this._rootKey || !!this.openState[directory];
  }

  /**
   * Open a directory and its parents, if they are not open yet.
   *
   * @param path - The path of the directory.
   */
  async reveal(path: string): Promise<void> {
    const parents = this._parents(this._directoryKey(path));
    if (!parents.every(parent => this.isOpen(parent))) {
      await this.cd(path);
    }
  }

  /**
   * Update the items from the known contents of the open directories.
   */
  private _updateItems(): void {
    if (this.isDisposed) {
      return;
    }

    const items: Contents.IModel[] = [];
    const addItems = (directory: string) => {
      for (const item of this._children.get(directory) ?? []) {
        items.push(item);
        if (item.type === 'directory' && this.isOpen(item.path)) {
          addItems(this._directoryKey(item.path));
        }
      }
    };
    addItems(this._rootKey);

    // @ts-ignore
    this.handleContents({
      name: this.rootPath,
      path: this.rootPath,
      type: 'directory',
      content: items
    });
    this._saveOpenState();

    // This emits the `refreshed` signal.
    this.onRunningChanged(
      this.manager.services.sessions,
      this.manager.services.sessions.running()
    );
  }

  /**
   * Run a method of the base class that refreshes the model although only the
   * selection of the items to show changes.
   */
  private _withoutFetch(method: () => void): void {
    this._skipFetch = true;
    try {
      method();
    } finally {
      this._skipFetch = false;
    }
  }

  private _hasDirectory(parent: string, directory: string): boolean {
    return !!this._children
      .get(parent)
      ?.some(
        item =>
          item.type === 'directory' &&
          this._directoryKey(item.path) === directory
      );
  }

  /**
   * List a directory and the open directories visible in it.
   */
  private _openDirectories(directory: string): string[] {
    const directories = [directory];
    for (const item of this._children.get(directory) ?? []) {
      if (item.type === 'directory' && this.isOpen(item.path)) {
        directories.push(
          ...this._openDirectories(this._directoryKey(item.path))
        );
      }
    }
    return directories;
  }

  /**
   * Fetch the content of a directory.
   *
   * #### Notes
   * This must not change which directories are open: the user can open and
   * close directories in the meantime.
   */
  private async _fetchDirectory(directory: string): Promise<void> {
    const request = ++this._lastRequest;
    const { content } = await this.contentManager.get(directory);

    // Ignore the response if the one of a later request came first.
    if (
      !this.isDisposed &&
      request > (this._appliedRequests.get(directory) ?? 0)
    ) {
      this._appliedRequests.set(directory, request);
      this._children.set(directory, this.sortContents(content ?? []));
    }
  }

  /**
   * Fetch several directories, a few at a time.
   *
   * @param directories - The directories to fetch.
   * @param required - The directory whose failure is an error.
   */
  private async _fetchDirectories(
    directories: string[],
    required: string
  ): Promise<void> {
    const queue = [...directories];
    const fetchNext = async (): Promise<void> => {
      while (queue.length > 0) {
        const directory = queue.shift()!;
        try {
          await this._fetchDirectory(directory);
        } catch (error) {
          if (directory === required) {
            queue.length = 0;
            throw error;
          }
          this._onFetchError(directory, error);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(MAX_REQUESTS, queue.length) }, fetchNext)
    );
  }

  /**
   * Fetch a directory and the open directories in it.
   *
   * @param directory - The directory to fetch.
   * @param onlyMissing - Whether to skip the directories in it whose content is
   * known.
   */
  private async _fetchOpenDirectories(
    directory: string,
    onlyMissing = false
  ): Promise<void> {
    const fetched = new Set<string>();
    while (!this.isDisposed) {
      // The content of a directory can reveal other open directories.
      const directories = this._openDirectories(directory).filter(
        path =>
          !fetched.has(path) &&
          !(onlyMissing && path !== directory && this._children.has(path))
      );
      if (directories.length === 0) {
        return;
      }
      directories.forEach(path => fetched.add(path));
      await this._fetchDirectories(directories, directory);
    }
  }

  /**
   * Handle the failure to fetch a directory: one unreadable directory must not
   * prevent the others from being updated.
   */
  private _onFetchError(directory: string, error: any): void {
    if (error?.response?.status === 404) {
      this._forget(directory);
    } else {
      console.warn(`Failed to list the directory "${directory}"`, error);
    }
  }

  /**
   * Forget a directory and all the directories in it.
   */
  private _forget(directory: string): void {
    const isInside = (path: string) =>
      path === directory || path.startsWith(directory + '/');
    Object.keys(this.openState)
      .filter(isInside)
      .forEach(path => delete this.openState[path]);
    Array.from(this._children.keys())
      .filter(isInside)
      .forEach(path => this._children.delete(path));
  }

  /**
   * Refresh the whole tree.
   *
   * #### Notes
   * Calls during a refresh share the next one, so that the items are at least
   * as recent as the call when the promise resolves.
   */
  private _refreshAll(): Promise<void> {
    if (this._nextRefresh) {
      return this._nextRefresh;
    }

    const start = (): Promise<void> => {
      this._nextRefresh = null;
      const refresh = this._fetchOpenDirectories(this._rootKey)
        .then(() => this._updateItems())
        .finally(() => {
          if (this._currentRefresh === refresh) {
            this._currentRefresh = null;
          }
        });
      this._currentRefresh = refresh;
      return refresh;
    };

    if (!this._currentRefresh) {
      return start();
    }
    this._nextRefresh = this._currentRefresh.then(start, start);
    return this._nextRefresh;
  }

  /**
   * Refresh the outdated directories.
   */
  private async _refreshOutdated(): Promise<void> {
    if (this._isRefreshingOutdated) {
      // They are handled by the current call.
      return;
    }
    this._isRefreshingOutdated = true;
    try {
      while (this._outdated.size > 0 && !this.isDisposed) {
        const visible = this._openDirectories(this._rootKey);
        const outdated = visible.filter(path => this._outdated.has(path));
        // The other ones are fetched when they are opened.
        this._outdated.forEach(path => {
          if (!outdated.includes(path)) {
            this._children.delete(path);
          }
        });
        this._outdated.clear();
        if (outdated.length === 0) {
          continue;
        }
        await this._fetchDirectories(outdated, this._rootKey);

        // A moved directory can be open without being known.
        let unknown: string[];
        const requested = new Set<string>();
        do {
          unknown = this._openDirectories(this._rootKey).filter(
            path => !this._children.has(path) && !requested.has(path)
          );
          unknown.forEach(path => requested.add(path));
          await this._fetchDirectories(unknown, this._rootKey);
        } while (unknown.length > 0);
        this._updateItems();
      }
    } finally {
      this._isRefreshingOutdated = false;
    }
  }

  private _serializeOpenState(): string {
    return JSON.stringify(Object.keys(this.openState).sort());
  }

  /**
   * Save which directories are open, if it changed.
   */
  private _saveOpenState(): void {
    // Do not overwrite the saved state before it is restored.
    if (!this._savedState || !this._stateKey || !this._canSave) {
      return;
    }
    const serialized = this._serializeOpenState();
    if (serialized !== this._savedOpenState) {
      this._savedOpenState = serialized;
      void this._savedState.save(this._stateKey, {
        openState: { ...this.openState }
      });
    }
  }

  /**
   * Change how the entries are sorted.
   */
  setSortOptions(options: {
    notebooksFirst?: boolean;
    naturally?: boolean;
  }): void {
    const sortOptions = { ...this._sortOptions, ...options };
    if (
      sortOptions.notebooksFirst === this._sortOptions.notebooksFirst &&
      sortOptions.naturally === this._sortOptions.naturally
    ) {
      return;
    }
    this._sortOptions = sortOptions;
    this._children.forEach((items, directory) => {
      this._children.set(directory, this.sortContents(items));
    });
    if (this._children.size > 0) {
      this._updateItems();
    }
  }

  /**
   * Sort the entries like the default file browser does: the directories
   * first, by name.
   *
   * @param data: The entries to sort
   * @returns the sorted entries
   */
  private sortContents(data: Contents.IModel[]): Contents.IModel[] {
    const { notebooksFirst, naturally } = this._sortOptions;
    const options = { numeric: naturally, sensitivity: 'base' } as const;
    let collator: Intl.Collator;
    try {
      const language = this.translator.languageCode?.replace('_', '-');
      collator = new Intl.Collator(language, options);
    } catch {
      // Invalid language code
      collator = new Intl.Collator(undefined, options);
    }

    const rank = (item: Contents.IModel) =>
      item.type === 'directory'
        ? 0
        : item.type === 'notebook' && notebooksFirst
        ? 1
        : 2;
    return [...data].sort(
      (a, b) => rank(a) - rank(b) || collator.compare(a.name, b.name)
    );
  }

  protected onFileChanged(
    sender: Contents.IManager,
    change: Contents.IChangedArgs
  ): void {
    const oldPath = change.oldValue?.path;
    const newPath = change.newValue?.path;

    if (oldPath && change.type !== 'save') {
      const oldKey = this._normalizePath(oldPath);
      const isOpen = Object.keys(this.openState).filter(
        path => path === oldKey || path.startsWith(oldKey + '/')
      );
      this._forget(oldKey);
      if (change.type === 'rename' && newPath) {
        // Keep the moved directories open.
        const newKey = this._normalizePath(newPath);
        isOpen.forEach(path => {
          this.openState[newKey + path.slice(oldKey.length)] = true;
        });
      }
    }

    for (const path of [oldPath, newPath]) {
      if (path) {
        const key = this._normalizePath(path);
        this._outdated.add(PathExt.dirname(key) || this._rootKey);
      }
    }
    this._refreshOutdated().catch(error => {
      console.warn('Failed to refresh the file browser', error);
    });
  }

  private _isRestored = new PromiseDelegate<void>();
  private _savedState: IStateDB | null = null;
  private _stateKey: string | null = null;
  private _path: string;
  private _pinnedPath: { path: string } | null = null;
  private contentManager: Contents.IManager;
  private openState: { [path: string]: boolean } = {};
  private _canSave = false;
  private _savedOpenState: string | null = null;
  private _skipFetch = false;
  private _lastNavigation = 0;
  private _sortOptions = { notebooksFirst: false, naturally: true };
  private _isPolling = false;

  // The sorted content of the directories.
  private _children = new Map<string, Contents.IModel[]>();
  private _lastRequest = 0;
  private _appliedRequests = new Map<string, number>();

  private _currentRefresh: Promise<void> | null = null;
  private _nextRefresh: Promise<void> | null = null;
  private _outdated = new Set<string>();
  private _isRefreshingOutdated = false;
}

/**
 * The filetree browser.
 */
export class FileTreeBrowser extends FileBrowser {
  constructor(options: FileTreeBrowser.IOptions) {
    super(options);

    this.crumbs.hide();

    this.showFileCheckboxes = false;
  }

  get showFileCheckboxes(): boolean {
    return false;
  }

  set showFileCheckboxes(value: boolean) {
    if (this.listing.setColumnVisibility) {
      this.listing.setColumnVisibility('is_selected', false);
      // @ts-ignore
      this._showFileCheckboxes = false;
    }
  }

  /**
   * Create a new directory in the current directory.
   */
  async createNewDirectory(): Promise<Contents.IModel> {
    // The new item must be visible to be renamed.
    await this.model.reveal(this.model.path);
    return super.createNewDirectory();
  }

  /**
   * Create a new file in the current directory.
   */
  async createNewFile(
    options: FileBrowser.IFileOptions
  ): Promise<Contents.IModel> {
    await this.model.reveal(this.model.path);
    return super.createNewFile(options);
  }

  /**
   * Select a file and make it visible, opening its parents if needed.
   *
   * #### Notes
   * This moves neither the focus nor the side panel, unlike the command to show
   * a file in the file browser.
   *
   * @param path - The path of the file, including the name of its drive.
   */
  async selectItemByPath(path: string): Promise<void> {
    const { model, listing } = this;
    const { contents } = model.manager.services;
    if (contents.driveName(path) !== model.driveName || listing.isRenaming) {
      return;
    }

    const selection = ++this._lastSelection;
    const directory = PathExt.dirname(path);
    if (listing.hasItem(path)) {
      model.path = directory ? '/' + directory : model.rootPath;
    } else {
      await model.cd('/' + PathExt.dirname(contents.localPath(path)));
    }
    if (
      selection === this._lastSelection &&
      !this.isDisposed &&
      !listing.isRenaming
    ) {
      listing.selectItemByPath(path);
    }
  }

  private _lastSelection = 0;

  protected createDirListing(options: DirListing.IOptions): DirListing {
    // @ts-ignore: _onPathChanged is private upstream, need to change this
    return new DirTreeListing({
      model: this.model,
      translator: this.translator
    });
  }

  set useFuzzyFilter(value: boolean) {
    // No-op
  }

  model: FilterFileTreeBrowserModel;

  // @ts-ignore: _onPathChanged is private upstream, need to change this
  listing: DirTreeListing;
}
