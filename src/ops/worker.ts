import { applyFilter, type FilterType } from './filters';
import { applyAdjustment, type AdjustType } from './adjust';

self.onmessage = (e: MessageEvent) => {
  const { id, kind, type, params, width, height, buffer } = e.data;
  try {
    const data = new Uint8ClampedArray(buffer);
    if (kind === 'filter') applyFilter(type as FilterType, params, { data, width, height });
    else applyAdjustment(type as AdjustType, params, data);
    (self as any).postMessage({ id, buffer: data.buffer }, [data.buffer]);
  } catch (err: any) {
    (self as any).postMessage({ id, error: String(err?.message || err) });
  }
};
