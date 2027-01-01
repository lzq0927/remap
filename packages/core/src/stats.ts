/** 比例的 95% 置信区间（Wilson 区间）：比例接近 0 或 1 时也不会越界。 */
export function wilson(ratio: number, n: number): [number, number] {
  if (n <= 0) return [0, 1];
  const z = 1.96,
    denominator = 1 + (z * z) / n,
    center = (ratio + (z * z) / (2 * n)) / denominator,
    half =
      (z * Math.sqrt((ratio * (1 - ratio)) / n + (z * z) / (4 * n * n))) /
      denominator;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
