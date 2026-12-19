import { Doc } from './doc';
import { Emitter } from './util';

export interface AppEvents {
  docs: void;      // list of open docs / active doc changed
  colors: void;
  tool: void;
  options: void;   // tool options changed
  view: void;      // zoom / pan / toggles changed
  toast: { text: string; kind?: 'info' | 'error' };
  render: void;    // overlay needs redraw
}

export interface ViewState { zoom: number; panX: number; panY: number; }

class AppState {
  events = new Emitter<AppEvents>();
  docs: Doc[] = [];
  doc: Doc | null = null;
  views = new Map<number, ViewState>();
  fg = '#000000';
  bg = '#ffffff';
  toolId = 'brush';
  showRulers = true;
  showGrid = false;
  showGuides = true;
  snap = true;
  gridSize = 32;
  /** Set while a modal interaction (e.g. free transform) owns the canvas. */
  modal: { name: string } | null = null;

  get view(): ViewState {
    const d = this.doc!;
    let v = this.views.get(d.id);
    if (!v) { v = { zoom: 1, panX: 0, panY: 0 }; this.views.set(d.id, v); }
    return v;
  }

  openDoc(d: Doc) {
    this.docs.push(d);
    this.setDoc(d);
  }
  setDoc(d: Doc | null) {
    this.doc = d;
    this.events.emit('docs');
  }
  closeDoc(d: Doc) {
    const i = this.docs.indexOf(d);
    if (i < 0) return;
    this.docs.splice(i, 1);
    this.views.delete(d.id);
    if (this.doc === d) this.setDoc(this.docs[i] || this.docs[i - 1] || null);
    else this.events.emit('docs');
  }
  setColors(fg?: string, bg?: string) {
    if (fg) this.fg = fg; if (bg) this.bg = bg;
    this.events.emit('colors');
  }
  toast(text: string, kind: 'info' | 'error' = 'info') { this.events.emit('toast', { text, kind }); }
}

export const app = new AppState();
