// The app's op runner: the shared worker pool with worker.ts loaded as its own file.
import { setOpsWorker } from './pool';
export { runOp } from './pool';

setOpsWorker(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
