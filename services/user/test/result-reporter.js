// Jest 리포터: 테스트 이름의 [ID]마다 artifacts/results/<ID>.json 을 쓴다(형식은 docs/testing.md "테스트 ID").
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
function hostEnv() {
  try {
    return Object.fromEntries(
      fs
        .readFileSync(path.join(ROOT, '.host/host.env'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split('=')),
    );
  } catch {
    return {};
  }
}
function kst() {
  return new Date(Date.now() + 9 * 3600e3).toISOString().replace(/\.\d{3}Z$/, '+09:00');
}

class ResultReporter {
  constructor() {
    this.ids = new Map();
  }
  onTestResult(test, result) {
    for (const a of result.testResults) {
      for (const m of a.fullName.matchAll(/\[([A-Z]+[0-9]+)\]/g)) {
        const cur = this.ids.get(m[1]) ?? { pass: true, evidence: [] };
        if (a.status === 'failed') cur.pass = false;
        if (a.status === 'pending' || a.status === 'skipped') continue;
        cur.evidence.push(`${a.status}: ${path.relative(ROOT, test.path)} › ${a.fullName}`);
        this.ids.set(m[1], cur);
      }
    }
  }
  onRunComplete() {
    const env = hostEnv();
    const dir = path.join(ROOT, 'artifacts/results');
    fs.mkdirSync(dir, { recursive: true });
    for (const [id, r] of this.ids) {
      if (r.evidence.length === 0) continue;
      const out = {
        id,
        result: r.pass ? 'PASS' : 'FAIL',
        evidence: r.evidence,
        at: kst(),
        host_os: env.HOST_OS ?? '',
        mem_profile: env.MEM_PROFILE ?? '',
      };
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(out, null, 2));
    }
  }
}
module.exports = ResultReporter;
