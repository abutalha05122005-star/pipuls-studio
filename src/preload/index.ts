import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { EventName, Events, Reply } from '@shared/contract';

const bridge = {
  call: (channel: string, input: unknown): Promise<Reply<unknown>> => ipcRenderer.invoke('call', channel, input),
  on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void {
    const wrapped = (_e: unknown, name: string, payload: Events[E]) => {
      if (name === event) listener(payload);
    };
    ipcRenderer.on('event', wrapped);
    return () => ipcRenderer.off('event', wrapped);
  },
  /** Starts dragging real files out of the window. */
  drag: (files: string[]) => ipcRenderer.send('drag', files),
  pathOf: (file: File) => webUtils.getPathForFile(file)
};

export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('pipulse', bridge);
