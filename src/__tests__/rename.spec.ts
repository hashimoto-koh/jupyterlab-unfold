import { Widget } from '@lumino/widgets';
import {
  DirTreeListing,
  FileTreeBrowser,
  FilterFileTreeBrowserModel
} from '../unfold';
import { createModel, sleep } from './utils';

// Private members of the listing used to drive it.
const internals = (listing: DirTreeListing) => listing as any;

const selected = (listing: DirTreeListing) =>
  Array.from(listing.selectedItems()).map(item => item.path);

const focused = (listing: DirTreeListing) =>
  internals(listing)._sortedItems[internals(listing)._focusIndex].path;

function mouse(
  listing: DirTreeListing,
  path: string,
  type: string,
  options: MouseEventInit = {}
) {
  const index = Array.from(listing.sortedItems()).findIndex(
    item => item.path === path
  );
  internals(listing)._items[index].dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, ...options })
  );
}

async function click(listing: DirTreeListing, path: string) {
  mouse(listing, path, 'mousedown');
  mouse(listing, path, 'mouseup');
  mouse(listing, path, 'click');
  await sleep(30);
}

/** Wait for the name editor, and return it. */
async function editor(listing: DirTreeListing): Promise<HTMLInputElement> {
  const node: HTMLInputElement = internals(listing)._editNode;
  for (let i = 0; i < 50 && !node.parentNode; i++) {
    await sleep(5);
  }
  expect(node.parentNode).not.toBeNull();
  return node;
}

/** The path of the item whose name is being edited. */
function editedPath(listing: DirTreeListing): string {
  const { _editNode, _items, _sortedItems } = internals(listing);
  const index = _items.findIndex((node: HTMLElement) =>
    node.contains(_editNode)
  );
  return _sortedItems[index].path;
}

describe('Operations on items of different directories', () => {
  let widget: Widget;

  async function open(model: FilterFileTreeBrowserModel, dirs: string[]) {
    await model.cd();
    for (const dir of dirs) {
      await model.toggle(dir);
    }
    await sleep(30);
  }

  async function createListing(
    tree: { [path: string]: string[] },
    dirs: string[]
  ) {
    const context = createModel(tree);
    const listing = new DirTreeListing({ model: context.model });
    widget = listing;
    Widget.attach(listing, document.body);
    await open(context.model, dirs);
    return { ...context, listing };
  }

  async function createBrowser(
    tree: { [path: string]: string[] },
    dirs: string[]
  ) {
    const context = createModel(tree);
    const browser = new FileTreeBrowser({
      id: 'test',
      model: context.model,
      restore: false
    } as any);
    widget = browser;
    Widget.attach(browser, document.body);
    await open(context.model, dirs);
    return { ...context, browser, listing: browser.listing };
  }

  afterEach(() => widget.dispose());

  describe('rename', () => {
    it('should rename the item opened with a right click', async () => {
      const { listing, renamed } = await createListing(
        { '': ['a/', 'b/'], a: ['x.txt'], b: ['x.txt'] },
        ['a', 'b']
      );
      await click(listing, 'a/x.txt');
      mouse(listing, 'b/x.txt', 'mousedown', { button: 2 });

      const done = listing.rename();
      const input = await editor(listing);
      input.value = 'y.txt';
      input.blur();
      await done;

      expect(renamed).toEqual([['b/x.txt', 'b/y.txt']]);
    });

    it('should rename a directory, not its child with the same name', async () => {
      const { listing, renamed } = await createListing(
        { '': ['p/'], p: ['p/'], 'p/p': [] },
        []
      );
      await click(listing, 'p');

      const done = listing.rename();
      const input = await editor(listing);
      input.value = 'q';
      input.blur();
      await done;

      expect(renamed).toEqual([['p', 'q']]);
    });

    it('should rename the edited item when clicking on another one', async () => {
      const { listing, model, renamed } = await createListing(
        { '': ['a/', 'b/'], a: ['x.txt'], b: ['x.txt'] },
        ['a', 'b']
      );
      await click(listing, 'b/x.txt');

      const done = listing.rename();
      const input = await editor(listing);
      input.value = 'y.txt';
      mouse(listing, 'a/x.txt', 'mousedown');
      await done;

      expect(renamed).toEqual([['b/x.txt', 'b/y.txt']]);
      expect(selected(listing)).toEqual(['a/x.txt']);
      expect(model.path).toBe('/a');
    });

    it('should keep the renamed item selected and focused', async () => {
      const { listing } = await createListing(
        { '': ['a/', 'b/'], a: ['y.txt'], b: ['x.txt'] },
        ['a', 'b']
      );
      await click(listing, 'b/x.txt');

      const done = listing.rename();
      const input = await editor(listing);
      input.value = 'y.txt';
      input.blur();
      await done;

      expect(selected(listing)).toEqual(['b/y.txt']);
      expect(focused(listing)).toBe('b/y.txt');
    });

    it('should not rename when the edition is cancelled', async () => {
      const { listing, model, renamed } = await createListing(
        { '': ['a/', 'b/'], a: ['x.txt'], b: ['x.txt'] },
        ['a', 'b']
      );
      await click(listing, 'a/x.txt');
      mouse(listing, 'b/x.txt', 'mousedown', { button: 2 });

      const done = listing.rename();
      const input = await editor(listing);
      input.value = 'y.txt';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await done;

      expect(renamed).toEqual([]);
      expect(selected(listing)).toEqual(['b/x.txt']);
      expect(model.path).toBe('/b');
    });
  });

  describe('current path', () => {
    it('should restore the current path after an operation, even failed', async () => {
      const { model } = createModel({ '': [] });
      widget = new Widget();
      model.path = '/a';
      await expect(
        model.withPath('b', async () => {
          expect(model.path).toBe('b');
          model.path = '/c';
          expect(model.path).toBe('b');
          throw new Error('failed');
        })
      ).rejects.toThrow('failed');
      expect(model.path).toBe('/c');
    });

    it('should keep the path of an operation started later', async () => {
      const { model } = createModel({ '': [] });
      widget = new Widget();
      const first = model.withPath('a', () => sleep(5));
      const second = model.withPath('b', async () => {
        await first;
        return model.path;
      });
      await expect(second).resolves.toBe('b');
      expect(model.path).toBe('');
    });

    it('should follow right clicks without opening nor closing', async () => {
      const { listing, model } = await createListing(
        { '': ['a/', 'b/', 'x.txt'], a: ['x.txt'], b: [] },
        ['a']
      );
      const rightClick = (path: string) =>
        mouse(listing, path, 'mousedown', { button: 2 });

      rightClick('a/x.txt');
      expect(model.path).toBe('/a');
      rightClick('b');
      expect(model.path).toBe('/b');
      expect(model.isOpen('b')).toBe(false);
      rightClick('a');
      expect(model.path).toBe('/a');
      expect(model.isOpen('a')).toBe(true);
      rightClick('x.txt');
      expect(model.path).toBe('');

      rightClick('a');
      listing.contentNode.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 2 })
      );
      expect(model.path).toBe('');
      expect(selected(listing)).toEqual(['a']);
    });
  });

  describe('new items', () => {
    it('should edit the new file, not another one with the same name', async () => {
      const { browser, listing, model, renamed } = await createBrowser(
        { '': ['a/', 'b/'], a: ['untitled.txt'], b: [] },
        ['a', 'b']
      );
      model.path = '/b';

      const done = browser.createNewFile({ ext: 'txt' });
      const input = await editor(listing);
      expect(editedPath(listing)).toBe('b/untitled.txt');
      input.value = 'new.txt';
      input.blur();
      await done;

      expect(renamed).toEqual([['b/untitled.txt', 'b/new.txt']]);
    });

    it('should open a closed directory to create an item in it', async () => {
      const { browser, listing, model } = await createBrowser(
        { '': ['a/'], a: ['b/'], 'a/b': [], 'a/b/Untitled Folder': [] },
        []
      );
      model.path = '/a/b';

      const done = browser.createNewDirectory();
      const input = await editor(listing);
      expect(editedPath(listing)).toBe('a/b/Untitled Folder');
      input.blur();
      await done;

      expect(model.isOpen('a')).toBe(true);
      expect(model.isOpen('a/b')).toBe(true);
    });
  });
});
