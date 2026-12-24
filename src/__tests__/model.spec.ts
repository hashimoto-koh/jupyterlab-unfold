import { FilterFileTreeBrowserModel } from '../unfold';
import { createModel, sleep } from './utils';

const paths = (model: FilterFileTreeBrowserModel) =>
  Array.from(model.items()).map(item => item.path);

/** A chain of nested directories: d0/d1/d2... */
function chain(depth: number) {
  const tree: { [path: string]: string[] } = { '': ['d0/'] };
  const dirs: string[] = [];
  for (let i = 0; i < depth; i++) {
    dirs.push(dirs.length ? `${dirs[i - 1]}/d${i}` : 'd0');
    tree[dirs[i]] = i + 1 < depth ? [`d${i + 1}/`] : ['leaf.txt'];
  }
  return { tree, dirs };
}

describe('FilterFileTreeBrowserModel', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  async function create(
    tree: { [path: string]: string[] },
    open: string[] = []
  ) {
    const context = createModel(tree);
    await context.model.refresh();
    for (const dir of open) {
      await context.model.toggle(dir);
    }
    context.requests.length = 0;
    return context;
  }

  describe('requests', () => {
    it('should close a directory at once, without any request', async () => {
      const { tree, dirs } = chain(10);
      const { model, requests } = await create(tree, dirs);
      expect(paths(model)).toHaveLength(11);

      void model.toggle(dirs[9]);
      expect(paths(model)).toHaveLength(10);
      expect(requests).toEqual([]);
    });

    it('should only fetch the directory to open', async () => {
      const { tree, dirs } = chain(10);
      const { model, requests } = await create(tree, dirs.slice(0, 9));

      await model.toggle(dirs[9]);
      expect(requests).toEqual([dirs[9]]);
      expect(paths(model)).toContain(`${dirs[9]}/leaf.txt`);
    });

    it('should show the known content at once, then update it', async () => {
      const tree = { '': ['a/'], a: ['old'] };
      const { model, requests } = await create(tree, ['a']);
      await model.toggle('a');
      tree.a = ['new'];

      const opened = model.toggle('a');
      expect(paths(model)).toEqual(['a', 'a/old']);
      await opened;
      expect(paths(model)).toEqual(['a', 'a/new']);
      expect(requests).toEqual(['a']);
    });

    it('should not wait for a refresh to open or close', async () => {
      const { model, server } = await create(
        { '': ['a/', 'b/'], a: ['x'], b: ['y'] },
        ['a']
      );
      server.latency = 40;
      const refreshed = model.cd('.');
      server.latency = 0;

      void model.toggle('a');
      expect(paths(model)).toEqual(['a', 'b']);
      await model.toggle('b');
      expect(paths(model)).toEqual(['a', 'b', 'b/y']);
      await refreshed;
      expect(paths(model)).toEqual(['a', 'b', 'b/y']);
    });

    it('should refresh the open directories in parallel, within a limit', async () => {
      const names = Array.from({ length: 20 }, (_, i) => `d${i}`);
      const tree: { [path: string]: string[] } = {
        '': names.map(name => `${name}/`)
      };
      names.forEach(name => (tree[name] = ['x']));
      const { model, requests, server } = await create(tree, names);

      server.latency = 2;
      server.maxActive = 0;
      await model.refresh();
      expect(requests.sort()).toEqual(['', ...names].sort());
      expect(server.maxActive).toBe(6);
    });

    it('should not fetch anything to filter items', async () => {
      const { model, requests } = await create(
        { '': ['a/', '.hidden', 'b'], a: ['ab'] },
        ['a']
      );
      expect(paths(model)).toEqual(['a', 'a/ab', 'b']);
      model.setFilter(item => (item.name.includes('b') ? {} : null));
      expect(paths(model)).toEqual(['a/ab', 'b']);
      model.setFilter(() => ({}));
      model.showHiddenFiles(true);
      expect(paths(model)).toContain('.hidden');
      await sleep(5);
      expect(requests).toEqual([]);
    });
  });

  describe('concurrency', () => {
    it('should not reopen a directory closed while it is fetched', async () => {
      const { model, server } = await create({ '': ['a/'], a: ['x'] }, ['a']);
      server.latency = 10;
      const refreshed = model.refresh();
      await sleep(3);
      await model.toggle('a');
      await refreshed;
      await model.refresh();
      expect(model.isOpen('a')).toBe(false);
      expect(paths(model)).toEqual(['a']);
    });

    it('should apply every click when clicking quickly', async () => {
      const { model, server } = await create({
        '': ['a/', 'b/', 'c/'],
        a: ['x'],
        b: ['x'],
        c: ['x']
      });
      server.latency = 5;
      await Promise.all(['a', 'b', 'a', 'c', 'a'].map(d => model.toggle(d)));
      expect(paths(model)).toEqual(['a', 'a/x', 'b', 'b/x', 'c', 'c/x']);
    });

    it('should ignore a response older than the applied one', async () => {
      const tree = { '': ['a/'], a: ['old'] };
      const { model, server } = await create(tree, ['a']);
      server.latency = 30;
      const slow = model.refresh();
      tree.a = ['new'];
      server.latency = 0;
      await model.cd('/a');
      expect(paths(model)).toEqual(['a', 'a/new']);
      await slow;
      expect(paths(model)).toEqual(['a', 'a/new']);
    });

    it('should share the refresh following the current one', async () => {
      const tree = { '': ['a'] };
      const { model, server, requests } = await create(tree);
      server.latency = 5;
      const first = model.refresh();
      tree[''] = ['b'];
      const others = [model.refresh(), model.refresh(), model.refresh()];
      await others[0];
      expect(paths(model)).toEqual(['b']);
      await Promise.all([first, ...others]);
      expect(requests).toEqual(['', '']);
    });
  });

  describe('automatic refresh', () => {
    it('should start with the first refresh, and keep directories closed', async () => {
      const tree = { '': ['a/', 'b/'], a: ['x'], b: ['y'] };
      const { model, state } = createModel(tree, undefined, 20);
      await model.restore('test');
      await model.refresh();
      await model.toggle('a');
      state.save.mockClear();

      tree.a = ['new'];
      await sleep(100);
      expect(paths(model)).toEqual(['a', 'a/new', 'b']);
      expect(state.save).not.toHaveBeenCalled();

      await model.toggle('a');
      await sleep(60);
      expect(paths(model)).toEqual(['a', 'b']);
      model.dispose();
    });
  });

  describe('failures', () => {
    it('should close a directory that cannot be opened', async () => {
      const { model, failures } = await create({ '': ['a/'], a: [] });
      failures.a = 403;
      await expect(model.toggle('a')).rejects.toThrow('403');
      expect(model.isOpen('a')).toBe(false);
    });

    it('should update the other directories when one fails', async () => {
      const tree = { '': ['a/', 'b/'], a: ['x'], b: ['y'] };
      const { model, failures } = await create(tree, ['a', 'b']);
      failures.a = 500;
      tree.b = ['z'];
      await model.refresh();
      expect(paths(model)).toEqual(['a', 'a/x', 'b', 'b/z']);
      expect(warn).toHaveBeenCalled();
    });

    it('should reject when the root cannot be read, and recover', async () => {
      const tree = { '': ['a'] };
      const { model, failures } = await create(tree);
      failures[''] = 500;
      await expect(model.cd('.')).rejects.toThrow('500');
      expect(paths(model)).toEqual(['a']);
      delete failures[''];
      tree[''] = ['b'];
      await model.cd('.');
      expect(paths(model)).toEqual(['b']);
    });
  });

  describe('navigation', () => {
    it('should open the parents of a directory', async () => {
      const { tree, dirs } = chain(3);
      const { model } = await create(tree);
      await model.cd('/d0/d1/d2');
      expect(paths(model)).toEqual([...dirs, 'd0/d1/d2/leaf.txt']);
    });

    it('should ignore what does not exist, and files', async () => {
      const { model, state } = await create({ '': ['a/', 'f'], a: [] });
      await model.restore('test');
      await model.cd('/a/missing/b');
      await model.cd('/f');
      await model.cd('..');
      expect(paths(model)).toEqual(['a', 'f']);
      expect(state.save.mock.calls.pop()![1]).toEqual({
        openState: { a: true }
      });
    });
  });

  describe('file changes', () => {
    it('should only fetch the parent directory', async () => {
      const { model, manager, requests } = await create(
        { '': ['a/', 'b/'], a: ['x'], b: ['y'] },
        ['a', 'b']
      );
      await manager.newUntitled({ path: '/b' });
      await sleep(5);
      expect(requests).toEqual(['b']);
      expect(paths(model)).toContain('b/untitled.txt');
    });

    it('should not fetch closed directories until they are opened', async () => {
      const { model, manager, requests } = await create(
        { '': ['a/'], a: ['x'] },
        ['a']
      );
      await model.toggle('a');
      await manager.newUntitled({ path: 'a' });
      await sleep(5);
      expect(requests).toEqual([]);
      await model.toggle('a');
      expect(paths(model)).toEqual(['a', 'a/untitled.txt', 'a/x']);
    });

    it('should group the requests of many changes', async () => {
      const files = Array.from({ length: 30 }, (_, i) => `f${i}`);
      const { model, manager, requests } = await create(
        { '': ['a/'], a: [...files] },
        ['a']
      );
      await Promise.all(files.map(f => manager.deleteFile(`a/${f}`)));
      await sleep(10);
      expect(paths(model)).toEqual(['a']);
      expect(requests.length).toBeLessThanOrEqual(2);
    });

    it('should keep renamed directories open', async () => {
      const { model, manager } = await create(
        { '': ['a/', 'c/'], a: ['b/'], 'a/b': ['x'], c: [] },
        ['a', 'a/b']
      );
      await manager.rename('a', 'z');
      await sleep(10);
      expect(paths(model)).toEqual(['c', 'z', 'z/b', 'z/b/x']);

      await model.toggle('c');
      await manager.rename('z', 'c/z');
      await sleep(10);
      expect(paths(model)).toEqual(['c', 'c/z', 'c/z/b', 'c/z/b/x']);
    });

    it('should forget deleted directories', async () => {
      const tree: { [path: string]: string[] } = { '': ['a/'], a: ['x'] };
      const { model, manager } = await create(tree, ['a']);
      await manager.deleteFile('a');
      await sleep(5);
      expect(paths(model)).toEqual([]);
      tree[''] = ['a/'];
      tree.a = ['y'];
      await model.refresh();
      expect(paths(model)).toEqual(['a']);
    });
  });

  describe('saved state', () => {
    const tree = () => ({ '': ['a/', 'b/'], a: ['x'], b: ['y'] });

    it('should restore the state, including the one of older versions', async () => {
      const { model, state } = createModel(tree(), {
        openState: { '.': true, '': true, a: true, b: false }
      });
      await model.restore('test');
      await model.restored;
      expect(state.fetch).toHaveBeenCalledWith('file-browser-test:openState');
      expect(paths(model)).toEqual(['a', 'a/x', 'b']);
      expect(state.save).not.toHaveBeenCalled();
    });

    it('should save the state only when it changes', async () => {
      const { model, state } = createModel(tree());
      await model.restore('test');
      state.save.mockClear();
      await model.cd('.');
      await model.refresh();
      expect(state.save).not.toHaveBeenCalled();
      await model.toggle('b');
      expect(state.save.mock.calls).toEqual([
        ['file-browser-test:openState', { openState: { b: true } }]
      ]);
    });

    it('should not overwrite the state before it is restored', async () => {
      const { model, state } = createModel(tree(), { openState: { a: true } });
      const restored = model.restore('test');
      model.showHiddenFiles(false);
      await model.refresh();
      await restored;
      expect(state.save).not.toHaveBeenCalled();
      expect(paths(model)).toEqual(['a', 'a/x', 'b']);
    });

    it('should be restored even if a directory cannot be read', async () => {
      const { model, failures, state } = createModel(tree(), {
        openState: { a: true, b: true }
      });
      failures.a = 403;
      await model.restore('test');
      await model.restored;
      expect(paths(model)).toEqual(['a', 'b', 'b/y']);

      const other = createModel(tree(), { openState: { a: true } });
      other.failures[''] = 500;
      await other.model.restore('test');
      await other.model.restored;
      delete other.failures[''];
      await other.model.refresh();
      expect(paths(other.model)).toEqual(['a', 'a/x', 'b']);
      expect(state.remove).not.toHaveBeenCalled();
    });
  });
});
