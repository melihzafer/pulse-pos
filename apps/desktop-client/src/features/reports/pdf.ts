import jsPDF from 'jspdf';

/**
 * A PDF report drawn on canvas pages. The fonts built into jsPDF cannot write Turkish or
 * Bulgarian letters; the app's own font on a canvas can.
 */
export type PdfBlock =
  | { kind: 'title' | 'heading' | 'text'; text: string }
  /** widths are shares of the page width; numbers belong in right-aligned columns */
  | { kind: 'table'; head: string[]; rows: string[][]; widths: number[]; right: number[] };

const WIDTH = 1240;
const HEIGHT = 1754;
const MARGIN = 80;
const FONT = '"Inter Variable", "Segoe UI", sans-serif';

export async function savePdf(fileName: string, blocks: PdfBlock[]) {
  await document.fonts.load(`22px ${FONT}`);
  await document.fonts.load(`600 22px ${FONT}`);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('NO_CANVAS');
  const doc = new jsPDF({ unit: 'px', format: [WIDTH, HEIGHT], compress: true, hotfixes: ['px_scaling'] });
  let y = MARGIN;
  let pages = 0;

  const clear = () => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, WIDTH, HEIGHT);
    y = MARGIN;
  };
  const flush = () => {
    if (pages > 0) doc.addPage();
    pages += 1;
    context.font = `18px ${FONT}`;
    context.fillStyle = '#62697a';
    context.textAlign = 'right';
    context.fillText(String(pages), WIDTH - MARGIN, HEIGHT - 40);
    doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, WIDTH, HEIGHT);
  };
  /** Starts a new page when the next part does not fit. Returns true when it did. */
  const room = (height: number) => {
    if (y + height <= HEIGHT - MARGIN) return false;
    flush();
    clear();
    return true;
  };
  const write = (text: string, x: number, width: number, align: 'left' | 'right') => {
    let shown = text;
    while (shown.length > 1 && context.measureText(shown).width > width) shown = `${shown.slice(0, -2)}…`;
    context.textAlign = align;
    context.fillText(shown, align === 'right' ? x + width : x, y);
  };

  clear();
  for (const block of blocks) {
    if (block.kind !== 'table') {
      const [size, weight, height] = block.kind === 'title' ? [36, 600, 52] : block.kind === 'heading' ? [26, 600, 56] : [20, 400, 32];
      room(height);
      y += height - 12;
      context.font = `${weight} ${size}px ${FONT}`;
      context.fillStyle = '#181b21';
      write(block.text, MARGIN, WIDTH - MARGIN * 2, 'left');
      y += 12;
      continue;
    }
    const row = (cells: string[], head: boolean) => {
      context.font = `${head ? 600 : 400} 18px ${FONT}`;
      context.fillStyle = '#181b21';
      y += 24;
      let x = MARGIN;
      cells.forEach((cell, i) => {
        const width = block.widths[i] * (WIDTH - MARGIN * 2);
        write(cell, x, width - 16, block.right.includes(i) ? 'right' : 'left');
        x += width;
      });
      y += 10;
      context.fillStyle = head ? '#c7ccd4' : '#e1e4e9';
      context.fillRect(MARGIN, y, WIDTH - MARGIN * 2, 1);
    };
    const titled = block.head.some(Boolean);
    room(80);
    if (titled) row(block.head, true);
    for (const cells of block.rows) {
      if (room(40) && titled) row(block.head, true);
      row(cells, false);
    }
  }
  flush();
  doc.save(fileName);
}
