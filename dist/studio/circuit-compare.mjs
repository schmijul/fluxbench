// Sweep grids can differ. Interpolate the browser's scalar ordinate at native
// samples strictly within the shared domain. Frequency uses the plotted log axis.
export function compareTraces(browser, native, axis) {
  let j = 0,
    maximum = 0,
    count = 0;
  const scale = axis === 'Hz' ? Math.log : (x) => x;
  for (const [x, v] of native) {
    if (x < browser[0][0] || x > browser.at(-1)[0]) continue;
    while (j < browser.length - 2 && browser[j + 1][0] < x) j++;
    const [xa, va] = browser[j],
      [xb, vb] = browser[j + 1];
    const t = (scale(x) - scale(xa)) / (scale(xb) - scale(xa));
    maximum = Math.max(maximum, Math.abs(v - (va + t * (vb - va))));
    count++;
  }
  return count ? { maximum, count } : null;
}
