// Puts the fast model (and its license note) in packages/halftone-editor/models for `npm pack`.
import { copyFileSync, mkdirSync } from 'node:fs';
const from = new URL('../public/models/', import.meta.url), to = new URL('../packages/halftone-editor/models/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const f of ['u2netp.onnx', 'README.md']) copyFileSync(new URL(f, from), new URL(f, to));
