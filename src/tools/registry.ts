import { app } from '../core/app';
import { view } from '../render/view';
import type { Tool } from './tool';
import { BrushTool, PencilTool, EraserTool, CloneTool, HealTool, SpotHealTool, DodgeTool, BurnTool, BlurTool, SharpenTool, SmudgeTool } from './paint';
import { marqueeRect, marqueeEllipse, LassoTool, PolyLassoTool, WandTool, objectSelect } from './select';
import { MoveTool, CropTool, StraightenTool, EyedropperTool, BucketTool, GradientTool, HandTool, ZoomTool } from './misc';
import { TextTool, PenTool, rectTool, ellipseTool, polygonTool, lineTool } from './vector';
import { TransformTool } from './transform';

export const transformTool = new TransformTool();

export const TOOL_GROUPS: Tool[][] = [
  [new MoveTool()],
  [marqueeRect(), marqueeEllipse()],
  [new LassoTool(), new PolyLassoTool()],
  [new WandTool(), objectSelect()],
  [new CropTool(), new StraightenTool()],
  [new EyedropperTool()],
  [new SpotHealTool(), new HealTool(), new CloneTool()],
  [new BrushTool(), new PencilTool()],
  [new EraserTool()],
  [new GradientTool(), new BucketTool()],
  [new BlurTool(), new SharpenTool(), new SmudgeTool()],
  [new DodgeTool(), new BurnTool()],
  [new TextTool()],
  [new PenTool(), rectTool(), ellipseTool(), polygonTool(), lineTool()],
  [new HandTool()],
  [new ZoomTool()],
];
const ALL: Tool[] = [...TOOL_GROUPS.flat(), transformTool];

export const tools = new Map(ALL.map(t => [t.id, t]));
export const groupCurrent = new Map<number, string>(TOOL_GROUPS.map((g, i) => [i, g[0].id]));

export function getTool(): Tool | null { return tools.get(app.toolId) || null; }

export function setTool(id: string) {
  if (app.toolId === id) return;
  const prev = getTool();
  if (prev?.id === 'transform' && transformTool.state) transformTool.commit();
  prev?.deactivate?.();
  app.toolId = id;
  const gi = TOOL_GROUPS.findIndex(g => g.some(t => t.id === id));
  if (gi >= 0) groupCurrent.set(gi, id);
  getTool()?.activate?.();
  app.events.emit('tool');
  view.updateCursor();
  view.request();
}

/** Keyboard shortcut → tool; repeated presses cycle through tools sharing the key. */
export function toolForKey(key: string, cycle: boolean): string | null {
  const k = key.toUpperCase();
  const gi = TOOL_GROUPS.findIndex(g => g.some(t => t.key === k));
  if (gi < 0) return null;
  const g = TOOL_GROUPS[gi].filter(t => t.key === k || TOOL_GROUPS[gi][0].key === k);
  const cur = groupCurrent.get(gi)!;
  if (cycle) { const i = g.findIndex(t => t.id === cur); return g[(i + 1) % g.length].id; }
  return g.some(t => t.id === cur) ? cur : g[0].id;
}

export function startTransform() {
  if (!app.doc) return;
  const prev = app.toolId;
  if (prev === 'transform') return;
  if (!transformTool.begin(prev)) return;
  transformTool.onEnd = () => { transformTool.onEnd = null; app.toolId = 'transform'; setTool(prev); };
  getTool()?.deactivate?.();
  app.toolId = 'transform';
  app.events.emit('tool');
}
