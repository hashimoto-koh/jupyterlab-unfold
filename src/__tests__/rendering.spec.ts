import { MessageLoop } from '@lumino/messaging';
import { Widget } from '@lumino/widgets';
import { DirTreeListing } from '../unfold';
import { createModel, sleep } from './utils';

describe('Rendering of the tree', () => {
  let listing: DirTreeListing;

  async function create(
    tree: { [path: string]: string[] },
    open: string[] = []
  ) {
    const context = createModel(tree);
    listing = new DirTreeListing({ model: context.model });
    Widget.attach(listing, document.body);
    listing.setColumnVisibility('is_selected', false);
    listing.setColumnVisibility('file_size', true);
    listing.setColumnVisibility('date_created', true);
    await context.model.refresh();
    for (const dir of open) {
      await context.model.toggle(dir);
    }
    MessageLoop.flush();
    await sleep(30);
    return context;
  }

  afterEach(() => listing.dispose());

  const rows = () => Array.from(listing.contentNode.children) as HTMLElement[];
  const row = (path: string) =>
    rows()[
      Array.from(listing.sortedItems()).findIndex(item => item.path === path)
    ];

  /** Check that each row shows its item. */
  function expectConsistent() {
    const items = Array.from(listing.sortedItems());
    expect((listing as any)._items).toEqual(rows());
    expect(rows().map(node => node.title.split('\n')[0])).toEqual(
      items.map(item => `Name: ${item.name}`)
    );
    rows().forEach((node, i) => {
      const depth = items[i].path.split('/').length - 1;
      expect(Array.from(node.children, child => child.className)).toEqual([
        ...Array(depth).fill('jp-DirListing-vbar'),
        'jp-DirListing-itemName',
        'jp-DirListing-itemFileSize',
        'jp-DirListing-itemModified',
        'jp-DirListing-itemCreated'
      ]);
      expect(node.classList.contains('jp-DirListing-item')).toBe(true);
    });
  }

  const files = Array.from({ length: 50 }, (_, i) => `f${i}`);

  it('should not change the DOM when nothing changes', async () => {
    await create({ '': ['a/', 'b/'], a: ['x'], b: files }, ['a', 'b']);
    expectConsistent();
    const observer = new MutationObserver(() => undefined);
    observer.observe(listing.contentNode, { childList: true, subtree: true });
    listing.update();
    MessageLoop.flush();
    expect(observer.takeRecords()).toEqual([]);
  });

  it('should only render the new rows', async () => {
    const { model } = await create({ '': ['a/', 'b/'], a: ['x'], b: files }, [
      'b'
    ]);
    const before = rows();
    // The base class only calls it for the items that it renders.
    const render = jest.spyOn(listing.renderer as any, 'updateItemSize');

    await model.toggle('a');
    MessageLoop.flush();
    expect(render).toHaveBeenCalledTimes(1);
    expect(rows().filter(node => !before.includes(node))).toEqual([row('a/x')]);
    expectConsistent();

    await model.toggle('a');
    MessageLoop.flush();
    expect(render).toHaveBeenCalledTimes(1);
    expect(rows()).toEqual(before);
    expectConsistent();
  });

  it('should stay consistent whatever changes', async () => {
    const tree: { [path: string]: string[] } = {
      '': ['a/', 'b/', 'm'],
      a: ['x', 'y'],
      b: ['c/', 'z'],
      'b/c': ['w']
    };
    const { model } = await create(tree, ['a', 'b', 'b/c']);
    const changes: (() => unknown)[] = [
      () => model.toggle('b'),
      () => model.toggle('b'),
      () => (tree.a = ['v', 'y', 'zz']),
      () => (tree[''] = ['a/', 'aa/', 'n']),
      () => (tree[''] = []),
      () => (tree[''] = ['b/', 'k'])
    ];
    for (const change of changes) {
      await change();
      await model.refresh();
      MessageLoop.flush();
      expectConsistent();
    }

    // In another order
    tree[''] = ['p', 'q', 'r'];
    await model.refresh();
    MessageLoop.flush();
    const items = Array.from(listing.sortedItems()).reverse();
    (listing as any)._sortedItems = items;
    listing.update();
    MessageLoop.flush();
    expectConsistent();
  });

  it('should update the icons of directories', async () => {
    const { model } = await create({ '': ['a/'], a: [] });
    const icon = () => row('a').querySelector('svg')!.getAttribute('data-icon');
    expect(icon()).toBe('ui-components:folder');
    await model.toggle('a');
    await sleep(40);
    expect(icon()).toBe('ui-components:folder-open');
    await model.toggle('a');
    await sleep(40);
    expect(icon()).toBe('ui-components:folder');
  });

  it('should keep the name editor when rows are added above', async () => {
    const tree = { '': ['a/', 'm'], a: ['x'] };
    const { model, renamed } = await create(tree);
    (listing as any)._selectItem(1, false, true);
    const done = listing.rename();
    await sleep(20);
    const input: HTMLInputElement = (listing as any)._editNode;
    expect(document.activeElement).toBe(input);
    input.value = 'n';

    tree[''].push('b');
    await model.toggle('a');
    MessageLoop.flush();
    expect(document.activeElement).toBe(input);
    expect(row('m').contains(input)).toBe(true);

    input.blur();
    await done;
    expect(renamed).toEqual([['m', 'n']]);
  });

  it('should keep the focus on the same item', async () => {
    const tree = { '': ['a/', 'm', 'z'], a: ['x', 'y'] };
    const { model } = await create(tree);
    (listing as any)._selectItem(1, false, true);
    MessageLoop.flush();
    await model.toggle('a');
    MessageLoop.flush();
    expect(row('m').contains(document.activeElement)).toBe(true);
    expect((listing as any)._focusIndex).toBe(3);

    // The focus goes to a neighbor when the item is removed.
    tree[''] = ['a/', 'z'];
    await model.refresh();
    MessageLoop.flush();
    expect(row('z').contains(document.activeElement)).toBe(true);
  });
});
