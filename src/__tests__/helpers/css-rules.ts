function splitTopLevelSelectors(raw: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (ch === "," && depth === 0) {
      result.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(raw.slice(start).trim());
  return result;
}

export function ruleBodies(styles: string, selector: string): string[] {
  const bodies: string[] = [];
  // 先剥掉注释：规则上方的注释会粘进选择器捕获组，导致带注释的规则查不到。
  const commentFree = styles.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of commentFree.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = splitTopLevelSelectors(match[1]);
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  if (bodies.length === 0) throw new Error(`Missing CSS rule for ${selector}`);
  return bodies;
}

