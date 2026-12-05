import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { create } from 'fontkit';
mkdirSync('public/excalidraw', { recursive: true });
cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', 'public/excalidraw/fonts', { recursive: true });

// The SDK ships Unicode-subset WOFF2 files. Record coverage so the vector-text
// renderer downloads only the subsets needed, not every font on every document.
const families = { 1: 'Virgil', 2: 'Liberation', 3: 'Cascadia', 5: 'Excalifont', 6: 'Nunito', 7: 'Lilita', 8: 'ComicShanns', 9: 'Liberation', 100: 'Xiaolai' };
const manifest = {};
for (const [id, folder] of Object.entries(families)) {
  manifest[id] = readdirSync(`public/excalidraw/fonts/${folder}`).filter(name => name.endsWith('.woff2')).map(name => {
    const file = `fonts/${folder}/${name}`;
    const font = create(new Uint8Array(readFileSync(`public/excalidraw/${file}`)));
    const ranges = [];
    for (const cp of [...font.characterSet].sort((a, b) => a - b)) {
      const last = ranges.at(-1);
      if (last && cp === last[1] + 1) last[1] = cp;
      else ranges.push([cp, cp]);
    }
    return { file, ranges };
  });
}
writeFileSync('public/excalidraw/font-manifest.json', JSON.stringify(manifest));
