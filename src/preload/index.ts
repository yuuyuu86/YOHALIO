import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type YohalioApi } from '../shared/api';

const api = Object.fromEntries(CHANNELS.map((c) => [c, (arg?: unknown) => ipcRenderer.invoke(`yohalio:${c}`, arg)])) as unknown as YohalioApi;
contextBridge.exposeInMainWorld('yohalio', api);
