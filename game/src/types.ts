// The parts of app.js (window.LudoTaxi) and of a sheet that the game uses.

export interface Sheet {
  id: string;            // "07"
  name: string;          // "Кале"
  width: number;         // sheet width on the ground, metres
  lat: number; lon: number;   // centre of the sheet
  rot: number;           // clockwise rotation, degrees
  z: number;             // stacking order on the map
  aspect: number;        // height / width of the scan
  small: HTMLImageElement;   // the preview scan, already loaded by app.js
}

export interface Sfx {
  putt(level: number): void;
  backfire(): void;
  honk(): void;
}

export interface LudoTaxi {
  toast(text: string): void;
  track(name: string, params?: Record<string, unknown>): void;
  sfx: Sfx;
  readonly night: boolean;
  /** Saved settings; `trip`: the mushroom's colour effect (a switch in the About dialog). */
  prefs: { trip: boolean };
  sheets: Sheet[];
  /** The main map's placement of a sheet: Web Mercator pixels at zoom 16, rotation in radians (clockwise). */
  sheetGeom(s: Sheet): { x: number; y: number; w: number; h: number; r: number };
  metersPerUnit(lat: number): number;
}

export interface StartOptions {
  sheet: Sheet;
  T: LudoTaxi;
  onExit?: () => void;
}
