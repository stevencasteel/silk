import { GLYPH_PATHS, GLYPH_VIEWBOX, type GlyphName } from "../../visual/palette/Glyphs";

/** Game-semantic glyph from Glyphs.ts (04 §4.4), coloured by `currentColor`. */
export function Glyph({ name, className, label }: { name: GlyphName; className?: string; label?: string }) {
  return (
    <svg
      className={"glyph" + (className ? " " + className : "")}
      viewBox={GLYPH_VIEWBOX}
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <path d={GLYPH_PATHS[name]} />
    </svg>
  );
}
