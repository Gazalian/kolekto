import os, subprocess, json
from kit import MODE, svg_doc
import illos

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "illustrations")
os.makedirs(OUT, exist_ok=True)

# 1) standalone SVG files with exact hex colours (+ PNG previews)
MODE["vars"] = False
for name, fn in illos.ALL.items():
    w, h, body = fn()
    with open(f"{OUT}/{name}.svg", "w") as f:
        f.write(svg_doc(w, h, body, title=name.replace("-", " ")))

# 2) React module: same drawings, colours as CSS variables (dark-mode aware)
MODE["vars"] = True
entries = []
for name, fn in illos.ALL.items():
    w, h, body = fn()
    entries.append((name, w, h, body))

camel = lambda n: "".join(p.capitalize() for p in n.split("-"))
lines = [
    "/**",
    " * Kolekto illustrations, generated from brand/illos.py. Do not edit by hand:",
    " * change the source and run `python3 docs/brand/kit/build_illos.py`.",
    " *",
    " * Drawn only from the Brand Book's graphic language (the Bar, the Count and",
    " * the mark). Colours are CSS variables (--illo-*) defined in tokens.css, so",
    " * every illustration follows light and dark mode.",
    " */",
    'import type { ReactElement } from "react";',
    "",
    "type Drawing = { w: number; h: number; body: string };",
    "",
    "const DRAWINGS = {",
]
for name, w, h, body in entries:
    lines.append(f"  {json.dumps(name)}: {{ w: {w}, h: {h}, body: {json.dumps(body)} }},")
lines += [
    "} satisfies Record<string, Drawing>;",
    "",
    "export type IllustrationName = keyof typeof DRAWINGS;",
    "export const illustrationNames = Object.keys(DRAWINGS) as IllustrationName[];",
    "",
    "export interface IllustrationProps {",
    "  name: IllustrationName;",
    "  /** Rendered width in px; height follows the drawing's aspect ratio. */",
    "  width?: number;",
    "  className?: string;",
    "  /** Give a label only when the picture carries meaning the text around it does not. */",
    "  label?: string;",
    "}",
    "",
    "export function Illustration({ name, width, className, label }: IllustrationProps): ReactElement {",
    "  const d: Drawing = DRAWINGS[name];",
    "  const w = width ?? d.w;",
    "  return (",
    "    <svg",
    "      xmlns=\"http://www.w3.org/2000/svg\"",
    "      viewBox={`0 0 ${d.w} ${d.h}`}",
    "      width={w}",
    "      height={Math.round((w * d.h) / d.w)}",
    "      className={className}",
    "      role={label ? \"img\" : undefined}",
    "      aria-label={label}",
    "      aria-hidden={label ? undefined : true}",
    "      focusable=\"false\"",
    "      // Static, build-time generated markup (no user input).",
    "      dangerouslySetInnerHTML={{ __html: d.body }}",
    "    />",
    "  );",
    "}",
    "",
]
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "Illustration.tsx"), "w") as f:
    f.write("\n".join(lines))

print(len(entries), "illustrations")
