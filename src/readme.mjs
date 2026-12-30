// Fills the numbers in README.template.md from the result files, so the text cannot drift from the measurements.
import { readFileSync, writeFileSync } from 'node:fs';
const read = f => JSON.parse(readFileSync(`results/${f}.json`)), a = read('attacks'), m = read('million');
const eur = c => c === 0 ? '€0' : c >= 1e8 ? `€${(c / 1e8).toFixed(c % 1e8 < 1e6 ? 0 : 2)} million` : `€${Math.round(c / 100).toLocaleString('en')}`;
const head = ['Attack', 'Rule in the bank database', '+ signatures, keys in the bank database', '+ separate guard', '+ daily limit, first version', '+ daily limit, final', '+ three guards'];
const table = [head, head.map(() => '---'), ...Object.entries(a.rows).map(([k, n]) => [n, ...a.levels.map(l => eur(a.stolenCents[k][l.id]))])].map(r => `| ${r.join(' | ')} |`).join('\n');
const limits = m.limits.map(l => `| €${l.euros.toLocaleString('en')} | €${(l.euros * 1.5).toLocaleString('en')} per customer | ${l.share}% |`).join('\n');
const rows = m.limits.map(l => `<tr><td>€${l.euros.toLocaleString('en')}</td><td>€${(l.euros * 1.5).toLocaleString('en')}</td><td>${l.share.toFixed(1)}%</td></tr>`).join('\n');
writeFileSync('docs/risk-assessment.html', readFileSync('docs/risk-assessment.template.html', 'utf8').replace('@@LIMITS@@', rows));
const tests = Number(process.argv[2]);
writeFileSync('README.md', readFileSync('README.template.md', 'utf8').replace('@@TABLE@@', table).replace('@@LIMITS@@', limits).replace('@@N@@', m.honestPayments.toLocaleString('en')).replace('@@WRONG@@', m.limits[1].wronglyBlocked)
  .replace('@@FR@@', m.forgedReleased).replace('@@F@@', m.forged.toLocaleString('en')).replace('@@MS@@', m.msPerDecision.toFixed(2)).replace('@@TESTS@@', tests));
