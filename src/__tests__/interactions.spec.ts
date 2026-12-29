import { Dialog } from '@jupyterlab/apputils';
import { MimeData } from '@lumino/coreutils';
import { ElementExt, Platform } from '@lumino/domutils';
import { Drag } from '@lumino/dragdrop';
import { MessageLoop } from '@lumino/messaging';
import { Widget } from '@lumino/widgets';
import { DirTreeListing, FileTreeBrowser } from '../unfold';
import { createModel, sleep } from './utils';

describe('Interactions with the tree', () => {
  let browser: FileTreeBrowser;
  let listing: DirTreeListing;

  async function create(
    tree: { [path: string]: string[] },
    open: string[] = []
  ) {
    const context = createModel(tree);
    browser = new FileTreeBrowser({
      id: 'test',
      model: context.model,
      restore: false
    } as any);
    listing = browser.listing;
    Widget.attach(browser, document.body);
    await context.model.refresh();
    for (const dir of open) {
      await context.model.toggle(dir);
    }
    MessageLoop.flush();
    await sleep(30);
    return context;
  }

  afterEach(() => {
    jest.restoreAllMocks();
    browser.dispose();
  });

  const paths = () => Array.from(listing.sortedItems(), item => item.path);
  const selected = () =>
    Array.from(listing.selectedItems(), item => item.path).sort();
  const row = (path: string): HTMLElement =>
    (listing as any)._items[paths().indexOf(path)];

  async function click(node: HTMLElement, options: MouseEventInit = {}) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      node.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, ...options })
      );
    }
    await sleep(10);
    MessageLoop.flush();
  }

  const doubleClick = (node: HTMLElement, options: MouseEventInit = {}) =>
    node.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        ...options
      })
    );

  describe('click', () => {
    const tree = () => ({ '': ['a/', 'b/', 'f'], a: ['x'], b: ['y'] });

    it.each([['ctrlKey'], ['shiftKey']])(
      'should only change the selection with %s',
      async modifier => {
        const { model } = await create(tree());
        await click(row('a'));
        expect(model.isOpen('a')).toBe(true);
        await click(row('a'));
        expect(model.isOpen('a')).toBe(false);

        await click(row('b'), { [modifier]: true });
        expect(selected()).toEqual(['a', 'b']);
        expect(paths()).toEqual(['a', 'b', 'f']);
        doubleClick(row('b'), { [modifier]: true });
        await sleep(10);
        expect(paths()).toEqual(['a', 'b', 'f']);
      }
    );

    it('should not open directories when clicking in the name editor', async () => {
      const { model, renamed } = await create(tree());
      (listing as any)._selectItem(0, false, true);
      const done = listing.rename();
      await sleep(20);
      const input: HTMLInputElement = (listing as any)._editNode;
      expect(row('a').contains(input)).toBe(true);

      await click(input);
      await click(input);
      doubleClick(input);
      await sleep(10);
      expect(model.isOpen('a')).toBe(false);
      expect(document.activeElement).toBe(input);

      input.value = 'z';
      input.blur();
      await done;
      expect(renamed).toEqual([['a', 'z']]);
    });
  });

  describe('open without a kernel', () => {
    const tree = () => ({
      '': ['a/', 'b.ipynb', 'c.txt'],
      a: ['b.ipynb']
    });

    it.each<[DirTreeListing.OpenWithoutKernelModifier, MouseEventInit]>([
      ['Alt', { altKey: true }],
      ['Ctrl', { ctrlKey: true }],
      ['Shift', { shiftKey: true }],
      ['Meta', { metaKey: true }],
      ['Ctrl+Alt', { ctrlKey: true, altKey: true }],
      ['Alt+Shift', { altKey: true, shiftKey: true }]
    ])(
      'should open only the clicked notebook with %s',
      async (key, options) => {
        const { manager, model } = await create(tree(), ['a']);
        browser.navigateToCurrentDirectory = false;
        await click(row('b.ipynb'));
        await click(row('c.txt'), { ctrlKey: true });
        listing.openWithoutKernelModifier = key;
        const opened = jest.fn();
        listing.onItemOpened.connect(opened);
        await click(row('a/b.ipynb'), { ...options, detail: 1 });
        await click(row('a/b.ipynb'), { ...options, detail: 2 });
        doubleClick(row('a/b.ipynb'), options);
        expect(selected()).toEqual(['b.ipynb', 'c.txt']);
        expect(model.path).toBe(model.rootPath);
        expect(opened).toHaveBeenCalledTimes(1);
        expect(manager.openOrReveal).toHaveBeenCalledTimes(1);
        expect(manager.openOrReveal).toHaveBeenCalledWith(
          'a/b.ipynb',
          'Notebook',
          undefined,
          undefined,
          { shouldStart: false, shouldReuse: false }
        );
      }
    );

    it('should require an exact match and preserve normal file opening', async () => {
      const { manager, model } = await create(tree());
      const alt = { altKey: true };
      const keys = { ...alt, ctrlKey: true };
      await click(row('b.ipynb'), keys);
      listing.openWithoutKernelModifier = 'Ctrl+Alt';
      await click(row('b.ipynb'), alt);
      await click(row('b.ipynb'), { ...keys, shiftKey: true });
      await click(row('b.ipynb'), { ...keys, button: 2 });
      await click(row('c.txt'), keys);
      await click(row('a'), keys);
      expect(model.isOpen('a')).toBe(false);
      await click(row('b.ipynb'));
      expect(manager.openOrReveal).not.toHaveBeenCalled();
      doubleClick(row('b.ipynb'));
      expect(manager.openOrReveal).toHaveBeenCalledWith('b.ipynb');

      browser.singleClickNavigation = true;
      await click(row('b.ipynb'), keys);
      expect(manager.openOrReveal).toHaveBeenCalledTimes(2);
      expect(manager.openOrReveal.mock.calls[1][1]).toBe('Notebook');
      listing.openWithoutKernelModifier = 'None';
      await click(row('b.ipynb'), keys);
      await click(row('b.ipynb'));
      expect(manager.openOrReveal).toHaveBeenCalledTimes(3);
      expect(manager.openOrReveal).toHaveBeenLastCalledWith('b.ipynb');
    });

    const altMouse = (type: string, options: MouseEventInit = {}) =>
      new MouseEvent(type, { bubbles: true, altKey: true, ...options });

    it('should cancel when the mouse is released outside the original row', async () => {
      const { manager } = await create(tree(), ['a']);
      listing.openWithoutKernelModifier = 'Alt';
      const notebook = row('b.ipynb');
      for (const target of [document.body, row('a/b.ipynb')]) {
        notebook.dispatchEvent(altMouse('mousedown'));
        target.dispatchEvent(altMouse('mouseup'));
        notebook.dispatchEvent(altMouse('click'));
      }
      expect(manager.openOrReveal).not.toHaveBeenCalled();
    });

    it('should forget an interrupted press when clicking empty space', async () => {
      const { manager } = await create(tree());
      listing.openWithoutKernelModifier = 'Alt';
      const notebook = row('b.ipynb');
      notebook.dispatchEvent(altMouse('mousedown'));
      listing.contentNode.dispatchEvent(altMouse('mousedown'));
      notebook.dispatchEvent(altMouse('mouseup'));
      notebook.dispatchEvent(altMouse('click'));
      expect(manager.openOrReveal).not.toHaveBeenCalled();
    });

    it('should cancel when DirListing starts dragging outside the tree', async () => {
      const { manager } = await create(tree());
      const start = jest
        .spyOn(Drag.prototype, 'start')
        .mockResolvedValue('none');
      listing.openWithoutKernelModifier = 'Alt';
      const notebook = row('b.ipynb');
      notebook.dispatchEvent(altMouse('mousedown'));
      document.body.dispatchEvent(altMouse('mousemove', { clientX: 50 }));
      expect(start).toHaveBeenCalledWith(50, 0);
      notebook.dispatchEvent(altMouse('mouseup'));
      notebook.dispatchEvent(altMouse('click'));
      expect(manager.openOrReveal).not.toHaveBeenCalled();
    });

    it('should not start a kernel if Alt is released before the click', async () => {
      const { manager } = await create(tree());
      browser.singleClickNavigation = true;
      listing.openWithoutKernelModifier = 'Alt';
      const notebook = row('b.ipynb');
      notebook.dispatchEvent(altMouse('mousedown'));
      notebook.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      notebook.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(manager.openOrReveal).not.toHaveBeenCalled();
      await click(notebook);
      expect(manager.openOrReveal).toHaveBeenCalledWith('b.ipynb');
    });

    it.each(['Ctrl', 'Ctrl+Alt'] as const)(
      'should leave %s clicks to the macOS context menu',
      async key => {
        const { manager, model } = await create(tree(), ['a']);
        jest.replaceProperty(Platform, 'IS_MAC', true);
        listing.openWithoutKernelModifier = key;
        await click(row('c.txt'));
        const options = { ctrlKey: true, altKey: key === 'Ctrl+Alt' };
        const notebook = row('a/b.ipynb');
        notebook.dispatchEvent(altMouse('mousedown', options));
        expect(selected()).toContain('a/b.ipynb');
        expect(model.path).toBe('/a');
        notebook.dispatchEvent(altMouse('mouseup', options));
        notebook.dispatchEvent(altMouse('click', options));
        expect(manager.openOrReveal).not.toHaveBeenCalled();
      }
    );

    it('should ignore an empty shortcut value on a plain click', async () => {
      const { manager } = await create(tree());
      listing.openWithoutKernelModifier =
        '' as DirTreeListing.OpenWithoutKernelModifier;
      await click(row('b.ipynb'));
      expect(selected()).toEqual(['b.ipynb']);
      expect(manager.openOrReveal).not.toHaveBeenCalled();
    });

    it('should not signal an open when the Notebook factory is unavailable', async () => {
      const { manager } = await create(tree());
      listing.openWithoutKernelModifier = 'Alt';
      manager.openOrReveal.mockReturnValueOnce(undefined);
      const opened = jest.fn();
      listing.onItemOpened.connect(opened);
      await click(row('b.ipynb'), { altKey: true });
      expect(manager.openOrReveal).toHaveBeenCalledTimes(1);
      expect(opened).not.toHaveBeenCalled();
    });
  });

  describe('drop', () => {
    function drop(paths: string[], target: string, ctrlKey = false) {
      const mimeData = new MimeData();
      mimeData.setData('application/x-jupyter-icontents', paths);
      const node = row(target);
      node.classList.add('jp-mod-dropTarget');
      const event = new MouseEvent('lm-drop', { bubbles: true, ctrlKey });
      Object.assign(event, { mimeData, proposedAction: 'move' });
      node.dispatchEvent(event);
      return sleep(10);
    }

    it('should not move or copy a directory into itself', async () => {
      const { manager, renamed } = await create(
        { '': ['a/', 'ab/'], a: ['b/'], 'a/b': ['x'], ab: [] },
        ['a', 'a/b']
      );
      for (const target of ['a', 'a/b', 'a/b/x']) {
        await drop(['a'], target);
        await drop(['a'], target, true);
      }
      expect(renamed).toEqual([]);
      expect(manager.copy).not.toHaveBeenCalled();

      // The name of another directory can start with the same characters.
      await drop(['a'], 'ab');
      expect(renamed).toEqual([['a', 'ab/a']]);
    });
  });

  describe('upload', () => {
    const file = () => new File(['x'], 'new.txt');

    // The files of the test environment cannot be read by its `FileReader`.
    const { FileReader } = window;
    beforeEach(() => {
      window.FileReader = class {
        result = 'data:text/plain;base64,eA==';
        onload: () => void = () => undefined;
        readAsDataURL() {
          setTimeout(() => this.onload());
        }
      } as any;
    });
    afterEach(() => {
      window.FileReader = FileReader;
    });

    it('should upload to the current directory', async () => {
      const { model, uploads } = await create({ '': ['a/'], a: ['x'] });
      await model.upload(file());
      await click(row('a'));
      await model.upload(file());
      await model.upload(file(), '');
      await model.upload(file(), '/a');
      expect(uploads).toEqual(['new.txt', 'a/new.txt', 'new.txt', 'a/new.txt']);
    });

    it('should ask before overwriting a file of the directory', async () => {
      const { model, uploads } = await create({
        '': ['a/', 'new.txt'],
        a: ['new.txt'],
        b: []
      });
      const launch = jest
        .spyOn(Dialog.prototype, 'launch')
        .mockResolvedValue({ button: { accept: false } } as any);
      try {
        await expect(model.upload(file(), '/a')).rejects.toBe(
          'File not uploaded'
        );
        await expect(model.upload(file(), '')).rejects.toBe(
          'File not uploaded'
        );
        expect(launch).toHaveBeenCalledTimes(2);
        await model.upload(file(), '/b');
        expect(launch).toHaveBeenCalledTimes(2);
      } finally {
        launch.mockRestore();
      }
      expect(uploads).toEqual(['b/new.txt']);
    });
  });

  describe('sort', () => {
    it('should follow the settings of the file browser', async () => {
      const { requests } = await create(
        {
          '': ['d10/', 'd2/', 'f10', 'F1', 'f2', 'z.ipynb'],
          d2: ['b10', 'b9', 'c.ipynb']
        },
        ['d2']
      );
      requests.length = 0;
      expect(paths()).toEqual(
        'd2 d2/b9 d2/b10 d2/c.ipynb d10 F1 f2 f10 z.ipynb'.split(' ')
      );

      browser.sortNotebooksFirst = true;
      expect(paths()).toEqual(
        'd2 d2/c.ipynb d2/b9 d2/b10 d10 z.ipynb F1 f2 f10'.split(' ')
      );

      browser.sortFileNamesNaturally = false;
      expect(paths()).toEqual(
        'd10 d2 d2/c.ipynb d2/b10 d2/b9 z.ipynb F1 f10 f2'.split(' ')
      );
      expect(requests).toEqual([]);
    });
  });

  describe('navigation', () => {
    const tree = () => ({
      '': ['a/', 'b/', 'same'],
      a: ['same'],
      b: ['same']
    });

    it('should select the item of the directory it goes to', async () => {
      const { model } = await create(tree(), ['a']);
      await model.cd('/b');
      expect(model.path).toBe('/b');
      await browser.selectItemByName('same');
      expect(selected()).toEqual(['b/same']);

      // The automatic refresh does not change the current directory.
      await model.cd('.');
      expect(model.path).toBe('/b');

      await model.cd('/');
      browser.clearSelectedItems();
      await browser.selectItemByName('same');
      expect(selected()).toEqual(['same']);
    });

    it('should keep the current directory on failure', async () => {
      const { model, failures } = await create(tree());
      const path = model.path;
      failures.b = 403;
      await expect(model.cd('/b')).rejects.toThrow('403');
      await model.cd('/missing');
      expect(model.path).toBe(path);
    });
  });

  describe('selection of the current document', () => {
    const tree = () => ({
      '': ['a/', 'b/', 'same'],
      a: ['c/', 'same', 'x'],
      'a/c': ['same'],
      b: ['same']
    });

    it('should not fetch anything when the file is visible', async () => {
      const { model, requests } = await create(tree(), ['a', 'b']);
      requests.length = 0;
      for (const path of ['b/same', 'same', 'a/same']) {
        await browser.selectItemByPath(path);
        expect(selected()).toEqual([path]);
      }
      expect(model.path).toBe('/a');
      await browser.selectItemByPath('same');
      expect(model.path).toBe(model.rootPath);
      expect(requests).toEqual([]);
    });

    it('should open the parents of the file', async () => {
      const { model } = await create(tree());
      await browser.selectItemByPath('a/c/same');
      expect(selected()).toEqual(['a/c/same']);
      expect(model.path).toBe('/a/c');
      expect(model.isOpen('b')).toBe(false);
    });

    it('should not move the focus', async () => {
      await create(tree(), ['a']);
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();
      await browser.selectItemByPath('a/c/same');
      await browser.selectItemByPath('a/x');
      MessageLoop.flush();
      expect(document.activeElement).toBe(input);
      input.remove();
    });

    it('should keep a selection that includes the file', async () => {
      await create(tree(), ['a']);
      await click(row('a/x'));
      await click(row('same'), { ctrlKey: true });
      await browser.selectItemByPath('a/x');
      expect(selected()).toEqual(['a/x', 'same']);
    });

    it('should follow the last document when switching quickly', async () => {
      const { model, server } = await create(tree());
      server.latency = 30;
      const slow = browser.selectItemByPath('a/c/same');
      server.latency = 0;
      await browser.selectItemByPath('b/same');
      await slow;
      expect(selected()).toEqual(['b/same']);
      expect(model.path).toBe('/b');
    });

    it('should do nothing for missing files and during a rename', async () => {
      const { model } = await create(tree(), ['a']);
      await click(row('a/x'));
      await browser.selectItemByPath('a/missing');
      expect(selected()).toEqual(['a/x']);

      const done = listing.rename();
      await sleep(20);
      await browser.selectItemByPath('b/same');
      expect(selected()).toEqual(['a/x']);
      expect(model.isOpen('b')).toBe(false);
      (listing as any)._editNode.blur();
      await done;
    });

    it('should scroll to the file once the browser is shown', async () => {
      await create(tree(), ['a']);
      const scroll = jest
        .spyOn(ElementExt, 'scrollIntoViewIfNeeded')
        .mockImplementation(() => undefined);
      browser.hide();
      await browser.selectItemByPath('a/x');
      expect(selected()).toEqual(['a/x']);
      expect(scroll).not.toHaveBeenCalled();
      browser.show();
      expect(scroll).toHaveBeenCalledWith(listing.contentNode, row('a/x'));
      scroll.mockClear();
      browser.hide();
      browser.show();
      expect(scroll).not.toHaveBeenCalled();
      scroll.mockRestore();
    });
  });

  it('should only fetch the root directory to go to it', async () => {
    const { model, requests } = await create({ '': ['a/'], a: ['x'] }, ['a']);
    requests.length = 0;
    await model.cd('/');
    expect(requests).toEqual(['']);
    expect(paths()).toEqual(['a', 'a/x']);
  });

  it('should scroll while dragging, and have no header', async () => {
    await create({ '': ['a'] });
    expect(listing.contentNode.getAttribute('data-lm-dragscroll')).toBe('true');
    expect(listing.node.querySelector('.jp-DirListing-header')).toBeNull();
  });
});
