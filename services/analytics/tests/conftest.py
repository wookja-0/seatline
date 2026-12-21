"""테스트 이름의 ID(test_a1_… → A1)마다 artifacts/results/<ID>.json 기록(형식은 docs/testing.md "테스트 ID")."""

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
_results: dict[str, dict] = {}


def pytest_runtest_logreport(report):
    if report.when != "call" and not (report.when == "setup" and report.failed):
        return
    m = re.match(r"test_([a-z]+\d+)_", report.nodeid.split("::")[-1])
    if not m:
        return
    i = m.group(1).upper()
    r = _results.setdefault(i, {"ok": True, "evidence": []})
    r["ok"] = r["ok"] and report.passed
    r["evidence"].append(f"{report.outcome}: services/analytics/{report.nodeid}")


def pytest_sessionfinish(session, exitstatus):
    env = {}
    try:
        env = dict(line.split("=", 1) for line in (ROOT / ".host/host.env").read_text().splitlines() if "=" in line)
    except OSError:
        pass
    out = ROOT / "artifacts/results"
    out.mkdir(parents=True, exist_ok=True)
    at = datetime.now(timezone(timedelta(hours=9))).replace(microsecond=0).isoformat()
    for i, r in _results.items():
        (out / f"{i}.json").write_text(
            json.dumps(
                {
                    "id": i,
                    "result": "PASS" if r["ok"] else "FAIL",
                    "evidence": r["evidence"],
                    "at": at,
                    "host_os": env.get("HOST_OS", ""),
                    "mem_profile": env.get("MEM_PROFILE", ""),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
