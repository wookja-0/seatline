"""K3: api/openapi/<svc>.yaml 의 경로·메서드·응답 코드가 docs/api.md 표와 같은지 비교한다.
사용: uv run --with pyyaml python scripts/contract/openapi_check.py  (실패하면 exit 1)"""

import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
SECTIONS = {"user": "user", "event-catalog": "event-catalog", "queue": "queue", "reservation": "reservation",
            "payment": "payment", "mock-pg": "mock-pg", "analytics": "analytics"}


def doc_ops() -> dict[str, dict[tuple[str, str], set[int]]]:
    out: dict[str, dict] = {}
    svc = None
    for line in (ROOT / "docs/api.md").read_text().splitlines():
        m = re.match(r"^## (\S+)", line)
        if m:
            svc = m.group(1) if m.group(1) in SECTIONS else None
            continue
        if not svc or not line.startswith("| `"):
            continue
        cols = [c.strip() for c in line.strip("|").split("|")]
        m = re.match(r"`(GET|POST|PUT|PATCH|DELETE) ([^`]+)`", cols[0])
        if not m:
            continue
        method, path = m.group(1).lower(), m.group(2).split(" ")[0]
        codes = {int(x) for c in cols[1:] for x in re.findall(r"(?<![\w.])([1-5]\d\d)(?=[\s`,·)(]|$)", c)}
        if not any(200 <= c < 400 for c in codes):
            codes.add(200)  # 성공 코드를 적지 않은 행은 200
        out.setdefault(svc, {})[(method, path)] = codes
    return out


def spec_ops(svc: str) -> dict[tuple[str, str], set[int]]:
    spec = yaml.safe_load((ROOT / f"api/openapi/{svc}.yaml").read_text())
    ops = {}
    for path, item in spec["paths"].items():
        for method, op in item.items():
            ops[(method, path)] = {int(c) for c in op["responses"]}
    return ops


def main() -> int:
    docs = doc_ops()
    bad = []
    for svc in SECTIONS:
        d = docs.get(svc, {})
        try:
            s = spec_ops(svc)
        except FileNotFoundError:
            bad.append(f"{svc}: api/openapi/{svc}.yaml 없음")
            continue
        for k in sorted(set(d) | set(s)):
            if k not in s:
                bad.append(f"{svc}: OpenAPI에 없음 {k[0].upper()} {k[1]}")
            elif k not in d:
                bad.append(f"{svc}: docs/api.md에 없음 {k[0].upper()} {k[1]}")
            elif d[k] - s[k]:
                bad.append(f"{svc}: {k[0].upper()} {k[1]} 응답 코드 누락 {sorted(d[k] - s[k])} (docs {sorted(d[k])}, openapi {sorted(s[k])})")
        print(f"{svc}: 경로 {len(d)}개 비교")
    for b in bad:
        print("  ✗", b)
    print("K3 PASS" if not bad else f"K3 FAIL {len(bad)}건")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
