// Manual benchmark for plainSessionTitle link scanning (not run by vitest).
import { performance } from 'node:perf_hooks';
import { plainSessionTitle } from '../src/data/plainTitle.ts';
import { plainSessionTitleRef } from '../src/__tests__/plainTitleRef.ts';

function ms(fn) {
  const t0 = performance.now();
  const out = fn();
  return { ms: performance.now() - t0, out };
}

const normal =
  'Build landing L2: **Read first** [doc](https://x.test/a_(b)) `x` and src/**/*.ts';
const adversarialParen = (n) => '[a](('.repeat(n) + ')';
const adversarialBracket = (n) => '[a]('.repeat(n) + ')';

console.log('normal title:', plainSessionTitle(normal));

for (const n of [2000, 4000, 8000]) {
  for (const [label, build] of [
    ['[a]((', adversarialParen],
    ['[a](', adversarialBracket],
  ]) {
    const s = build(n);
    const impl = ms(() => plainSessionTitle(s));
    const ref = ms(() => plainSessionTitleRef(s));
    const same = impl.out === ref.out;
    console.log(
      `${label} n=${n}  impl=${impl.ms.toFixed(1)}ms  ref=${ref.ms.toFixed(1)}ms  match=${same}`,
    );
    if (!same) process.exitCode = 1;
  }
}