declare module 'fontkit' {
  export interface PathCommand { command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath'; args: number[] }
  export interface Font {
    unitsPerEm: number;
    layout(text: string): {
      glyphs: { id: number; path: { commands: PathCommand[] } }[];
      positions: { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[];
      advanceWidth: number;
      direction: string;
    };
  }
  export function create(bytes: Uint8Array): Font;
}
