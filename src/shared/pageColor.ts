/**
 * Page colors that are easier on the eyes. A drawn page is recolored once,
 * pixel by pixel, so scrolling costs nothing extra. Pure: unit-tested.
 */
export type PageColor = "original" | "sepia" | "dark";

export const PAGE_COLORS: {
  id: PageColor;
  label: string;
  hint: string;
  page: string;
  text: string;
}[] = [
  {
    id: "original",
    label: "Original",
    hint: "As the PDF is",
    page: "#ffffff",
    text: "#000000",
  },
  {
    id: "sepia",
    label: "Sepia",
    hint: "Warm cream: easiest for long reading by day",
    page: "#f4ecd8",
    text: "#433422",
  },
  {
    id: "dark",
    label: "Dark",
    hint: "Soft dark gray: for reading at night",
    page: "#1e1e1e",
    text: "#d9d3c7",
  },
];

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * Recolors RGBA pixels in place. Sepia maps white to the page color and
 * black to the text color, keeping colors recognizable. Dark flips how
 * light each pixel is while keeping its hue (so a red figure stays red),
 * then maps onto the dark page and light text.
 */
export function recolor(data: Uint8ClampedArray, mode: PageColor): void {
  if (mode === "original") return;
  const spec = PAGE_COLORS.find((c) => c.id === mode)!;
  const [br, bg, bb] = rgb(spec.page);
  const [fr, fg, fb] = rgb(spec.text);
  if (mode === "sepia") {
    const lut = (f: number, b: number) =>
      Uint8ClampedArray.from(
        { length: 256 },
        (_, c) => f + ((b - f) * c) / 255,
      );
    const lr = lut(fr, br),
      lg = lut(fg, bg),
      lb = lut(fb, bb);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = lr[data[i]];
      data[i + 1] = lg[data[i + 1]];
      data[i + 2] = lb[data[i + 2]];
    }
    return;
  }
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    const shift = 255 - Math.max(r, g, b) - Math.min(r, g, b);
    data[i] = br + ((fr - br) * (r + shift)) / 255;
    data[i + 1] = bg + ((fg - bg) * (g + shift)) / 255;
    data[i + 2] = bb + ((fb - bb) * (b + shift)) / 255;
  }
}
