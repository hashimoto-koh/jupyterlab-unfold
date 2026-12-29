/* eslint-disable @typescript-eslint/ban-ts-comment */

import {
  ILabShell,
  JupyterFrontEnd,
  JupyterFrontEndPlugin,
  JupyterLab
} from '@jupyterlab/application';

import {
  FileBrowser,
  FilterFileBrowserModel,
  IFileBrowserFactory
} from '@jupyterlab/filebrowser';

import { IDocumentManager } from '@jupyterlab/docmanager';

import { WidgetTracker } from '@jupyterlab/apputils';

import { ISettingRegistry } from '@jupyterlab/settingregistry';

import { ITranslator } from '@jupyterlab/translation';

import { IStateDB } from '@jupyterlab/statedb';

import {
  DirTreeListing,
  FileTreeBrowser,
  FilterFileTreeBrowserModel
} from './unfold';

const SETTINGS_ID = 'jupyterlab-unfold:jupyterlab-unfold-settings';

/**
 * The file browser namespace token.
 */
const namespace = 'filebrowser';

const fileBrowserFactory: JupyterFrontEndPlugin<IFileBrowserFactory> = {
  id: 'jupyterlab-unfold:FileBrowserFactory',
  provides: IFileBrowserFactory,
  requires: [IDocumentManager, ITranslator, ISettingRegistry],
  optional: [IStateDB, JupyterLab.IInfo, ILabShell],
  activate: async (
    app: JupyterFrontEnd,
    docManager: IDocumentManager,
    translator: ITranslator,
    settings: ISettingRegistry,
    state: IStateDB | null,
    info: JupyterLab.IInfo | null,
    labShell: ILabShell | null
  ): Promise<IFileBrowserFactory> => {
    const setting = await settings.load(SETTINGS_ID);
    const enabled = (setting.get('enabled').composite as boolean) ?? true;

    const tracker = new WidgetTracker<FileBrowser>({ namespace });
    const createFileBrowser = (
      id: string,
      options: IFileBrowserFactory.IOptions = {}
    ) => {
      const stateObj =
        options.state === null
          ? undefined
          : options.state || state || undefined;

      const modelOptions: FilterFileBrowserModel.IOptions = {
        translator: translator,
        auto: options.auto ?? true,
        manager: docManager,
        driveName: options.driveName || '',
        refreshInterval: options.refreshInterval,
        refreshStandby: () => (info && !info.isConnected) || 'when-hidden',
        state: stateObj,
        allowFileUploads: options.allowFileUploads ?? true
      };

      if (!enabled) {
        const model = new FilterFileBrowserModel(modelOptions);
        const widget = new FileBrowser({
          id,
          model,
          restore: options.restore,
          translator,
          state: stateObj,
          renderer: options.renderer
        });

        // Track the newly created file browser.
        void tracker.add(widget);

        return widget;
      }

      const model = new FilterFileTreeBrowserModel(modelOptions);
      const widget = new FileTreeBrowser({
        id,
        model,
        restore: true,
        translator,
        app
      });

      const updateSettings = () => {
        widget.listing.singleClickToUnfold = setting.get('singleClickToUnfold')
          .composite as boolean;
        widget.listing.openWithoutKernelModifier = (setting.get(
          'openWithoutKernelModifier'
        ).composite ?? 'None') as DirTreeListing.OpenWithoutKernelModifier;
      };
      updateSettings();
      setting.changed.connect(updateSettings, widget);

      // JupyterLab only opens the directory of the current document when
      // "Navigate to current folder" is enabled: select the document too.
      void Promise.all([app.restored, model.restored]).then(() => {
        if (widget.isDisposed) {
          return;
        }
        labShell?.currentChanged.connect((_, { newValue }) => {
          const path =
            widget.navigateToCurrentDirectory && newValue
              ? docManager.contextForWidget(newValue)?.path
              : undefined;
          if (path) {
            widget.selectItemByPath(path).catch(error => {
              console.warn(`Failed to select ${path}`, error);
            });
          }
        }, widget);
      });

      // check the url in iframe and open
      const { pathname } = window.location;
      const treeIndex = pathname.indexOf('/tree/');
      if (treeIndex !== -1) {
        app.restored
          .then(async () => {
            const path = decodeURIComponent(
              pathname.substring(treeIndex + '/tree/'.length)
            );
            const { type } = await app.serviceManager.contents.get(path, {
              content: false
            });
            if (type !== 'directory') {
              docManager.openOrReveal(path);
            }
          })
          .catch(error => {
            console.warn('Failed to open the path of the URL', error);
          });
      }

      // Track the newly created file browser.
      void tracker.add(widget as any);

      return widget;
    };

    // @ts-ignore: DirListing._onPathChanged is private upstream, need to change this so we can remove the ignore
    return { createFileBrowser, tracker };
  }
};

export * from './unfold';

export default fileBrowserFactory;
