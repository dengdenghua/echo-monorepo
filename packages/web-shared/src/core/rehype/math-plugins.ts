import { useEffect, useState } from "react";
import type rehypeKatexPlugin from "rehype-katex";
import type remarkMathPlugin from "remark-math";

export type MathModules = {
  remarkMath: typeof remarkMathPlugin;
  rehypeKatex: typeof rehypeKatexPlugin;
};

let cachedMathModules: MathModules | null = null;
let mathLoadPromise: Promise<MathModules | null> | null = null;

export function loadMathModules(): Promise<MathModules | null> {
  if (cachedMathModules) return Promise.resolve(cachedMathModules);
  if (!mathLoadPromise) {
    mathLoadPromise = Promise.all([
      import("remark-math"),
      import("rehype-katex"),
    ])
      .then(([remarkMod, katexMod]) => {
        cachedMathModules = {
          remarkMath: remarkMod.default,
          rehypeKatex: katexMod.default,
        };
        return cachedMathModules;
      })
      .catch(() => {
        mathLoadPromise = null;
        return null;
      });
  }
  return mathLoadPromise;
}

export function useMathModules(): MathModules | null {
  const [modules, setModules] = useState<MathModules | null>(cachedMathModules);
  useEffect(() => {
    if (modules) return;
    let cancelled = false;
    void loadMathModules().then((loaded) => {
      if (!cancelled && loaded) setModules(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [modules]);
  return modules;
}
