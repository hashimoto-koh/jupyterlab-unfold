import { Contents } from '@jupyterlab/services';
import { Signal } from '@lumino/signaling';
import { FilterFileTreeBrowserModel } from '../unfold';

export const sleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms));

/**
 * A file browser model on top of an in-memory file system.
 *
 * @param tree - The entries by directory; names of directories end with '/'.
 */
export function createModel(
  tree: { [path: string]: string[] },
  savedState?: unknown,
  refreshInterval?: number
) {
  const owner = {};
  const renamed: [string, string][] = [];
  /** The directories requested from the server. */
  const requests: string[] = [];
  /** The status of the directories that cannot be read. */
  const failures: { [path: string]: number } = {};
  const server = { latency: 0, active: 0, maxActive: 0 };

  const fileChanged = new Signal<any, any>(owner);
  const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
  const strip = (path: string) => path.replace(/^\/+/, '');
  const split = (path: string) => {
    const i = path.lastIndexOf('/');
    return [path.slice(0, Math.max(i, 0)), path.slice(i + 1)];
  };

  /** The paths of the uploaded files. */
  const uploads: string[] = [];

  const contents = {
    fileChanged,
    save: async (path: string) => {
      uploads.push(path);
      return { path };
    },
    localPath: strip,
    driveName: () => '',
    get: async (
      path: string,
      options?: Contents.IFetchOptions
    ): Promise<Partial<Contents.IModel>> => {
      const dir = strip(path);
      if (options?.content === false) {
        const [parent, name] = split(dir);
        if (!tree[parent]?.includes(name)) {
          throw new Error(`404 ${path}`);
        }
        return { path };
      }
      requests.push(dir);
      // The content is the one at the time of the request.
      const entries = tree[dir] && [...tree[dir]];
      const status = failures[dir] ?? (entries ? 200 : 404);
      server.active++;
      server.maxActive = Math.max(server.maxActive, server.active);
      await sleep(server.latency);
      server.active--;
      if (status !== 200) {
        throw Object.assign(new Error(`${status} ${path}`), {
          response: { status }
        });
      }
      return {
        path,
        type: 'directory',
        content: entries.map(entry => {
          const name = entry.replace(/\/$/, '');
          return {
            name,
            path: join(dir, name),
            type: entry.endsWith('/')
              ? 'directory'
              : name.endsWith('.ipynb')
              ? 'notebook'
              : 'file',
            created: '2026-08-20T00:00:00Z',
            last_modified: '2026-08-27T00:00:00Z',
            size: 1,
            writable: true,
            content: null
          };
        })
      };
    }
  };

  const manager = {
    services: {
      contents,
      ready: Promise.resolve(),
      kernelspecs: { specs: null },
      sessions: {
        running: () => [],
        runningChanged: new Signal<any, any>(owner)
      }
    },
    registry: { getFileTypeForModel: () => undefined },
    activateRequested: new Signal<any, any>(owner),
    openOrReveal: jest.fn().mockReturnValue({}),
    rename: jest.fn(async (oldPath: string, newPath: string) => {
      renamed.push([oldPath, newPath]);
      const [oldDir, oldName] = split(oldPath);
      const [newDir, newName] = split(newPath);
      const entry = tree[oldDir].find(
        name => name.replace(/\/$/, '') === oldName
      )!;
      tree[oldDir] = tree[oldDir].filter(name => name !== entry);
      tree[newDir].push(entry.endsWith('/') ? `${newName}/` : newName);
      for (const dir of Object.keys(tree)) {
        if (dir === oldPath || dir.startsWith(`${oldPath}/`)) {
          tree[newPath + dir.slice(oldPath.length)] = tree[dir];
          delete tree[dir];
        }
      }
      fileChanged.emit({
        type: 'rename',
        oldValue: { path: oldPath },
        newValue: { path: newPath, name: newName }
      });
      return {};
    }),
    copy: jest.fn(async (path: string, directory: string) => ({})),
    deleteFile: jest.fn(async (path: string) => {
      const [dir, name] = split(path);
      tree[dir] = tree[dir].filter(entry => entry.replace(/\/$/, '') !== name);
      delete tree[path];
      fileChanged.emit({
        type: 'delete',
        oldValue: { path },
        newValue: null
      });
    }),
    newUntitled: jest.fn(async (options: Contents.ICreateOptions) => {
      const dir = strip(options.path ?? '');
      const isDirectory = options.type === 'directory';
      const name = isDirectory ? 'Untitled Folder' : 'untitled.txt';
      tree[dir].push(isDirectory ? `${name}/` : name);
      const newValue = { name, path: join(dir, name) };
      fileChanged.emit({ type: 'new', oldValue: null, newValue });
      return newValue;
    })
  };

  const state = {
    fetch: jest.fn(async () => savedState),
    save: jest.fn(async (id: string, value: any) => undefined),
    remove: jest.fn(async () => undefined)
  };

  const model = new FilterFileTreeBrowserModel({
    manager: manager as any,
    auto: false,
    refreshInterval,
    state: state as any
  });
  return {
    model,
    manager,
    renamed,
    requests,
    uploads,
    failures,
    server,
    state
  };
}
