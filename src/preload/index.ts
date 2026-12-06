import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CHANNELS, type YohalioApi, type AppEvent } from '../shared/api';

const api = Object.fromEntries(CHANNELS.map((c) => [c, (arg?: unknown) => ipcRenderer.invoke(`yohalio:${c}`, arg)])) as unknown as YohalioApi;
contextBridge.exposeInMainWorld('yohalio', api);

/** One-way events from main (navigate / notch toggle / blur). Only the data object is passed, never the IPC event. */
contextBridge.exposeInMainWorld('yohalioEvents', {
  on(cb: (e: AppEvent) => void) {
    const h = (_e: IpcRendererEvent, data: AppEvent) => cb(data);
    ipcRenderer.on('yohalio:event', h);
    return () => { ipcRenderer.removeListener('yohalio:event', h); };
  },
});
