import type { View } from '../render/view';

export interface PointerInfo {
  x: number; y: number;       // doc space (float)
  sx: number; sy: number;     // screen space (CSS px, relative to canvas)
  button: number;
  shift: boolean; alt: boolean; ctrl: boolean;
  pressure: number;
  e: PointerEvent;
}

export interface Tool {
  id: string;
  label: string;
  key?: string;
  icon: string;
  group: string;
  cursor?: () => string;
  /** radius in doc px to draw a circular brush cursor */
  brushRadius?: () => number;
  down?(p: PointerInfo): void;
  move?(p: PointerInfo): void;   // while pressed
  up?(p: PointerInfo): void;
  hover?(p: PointerInfo): void;
  dblclick?(p: PointerInfo): void;
  keydown?(e: KeyboardEvent): boolean;
  overlay?(ctx: CanvasRenderingContext2D, v: View): void;
  options?(): HTMLElement;
  activate?(): void;
  deactivate?(): void;
}
