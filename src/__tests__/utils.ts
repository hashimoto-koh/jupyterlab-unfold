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
export function createModel(tree: { [path: string]: string[] }) {
  const owner = {};
  const renamed: [string, string][] = [];
  const fileChanged = new Signal<any, any>(owner);
  const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
  const strip = (path: string) => path.replace(/^\/+/, '');

  const contents = {
    fileChanged,
    localPath: strip,
    driveName: () => '',
    get: async (path: string): Promise<Partial<Contents.IModel>> => {
      if (!tree[strip(path)]) {
        throw new Error(`404 ${path}`);
      }
      return {
        path,
        type: 'directory',
        content: tree[strip(path)].map(entry => {
          const name = entry.replace(/\/$/, '');
          return {
            name,
            path: join(strip(path), name),
            type: entry.endsWith('/') ? 'directory' : 'file',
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
    rename: jest.fn(async (oldPath: string, newPath: string) => {
      renamed.push([oldPath, newPath]);
      const split = (path: string) => {
        const i = path.lastIndexOf('/');
        return [path.slice(0, Math.max(i, 0)), path.slice(i + 1)];
      };
      const [oldDir, oldName] = split(oldPath);
      const [newDir, newName] = split(newPath);
      tree[oldDir] = tree[oldDir].filter(name => name !== oldName);
      tree[newDir].push(newName);
      return {};
    }),
    newUntitled: jest.fn(async (options: Contents.ICreateOptions) => {
      const dir = strip(options.path ?? '');
      const isDirectory = options.type === 'directory';
      const name = isDirectory ? 'Untitled Folder' : 'untitled.txt';
      tree[dir].push(isDirectory ? `${name}/` : name);
      return { name, path: join(dir, name) };
    })
  };

  const model = new FilterFileTreeBrowserModel({
    manager: manager as any,
    auto: false
  });
  return { model, manager, renamed };
}
