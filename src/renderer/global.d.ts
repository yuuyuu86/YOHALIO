import type { YohalioApi, AppEvent } from '../shared/api';
declare global { interface Window { yohalio: YohalioApi; yohalioEvents: { on(cb: (e: AppEvent) => void): () => void } } }
export {};
