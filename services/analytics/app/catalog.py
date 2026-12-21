"""event-catalog 공개 API(메시 안 직접 호출)로 회차·좌석 수·제목을 가져온다."""

import time

import httpx


class Catalog:
    def __init__(self, base: str, client: httpx.AsyncClient | None = None):
        self.base = base
        self.client = client or httpx.AsyncClient(timeout=3.0)
        self._titles: tuple[float, dict[str, str]] = (0.0, {})

    async def event(self, event_id: str) -> dict | None:
        r = await self.client.get(f"{self.base}/api/events/{event_id}")
        if r.status_code in (400, 404):
            return None
        r.raise_for_status()
        return r.json()

    async def titles(self) -> dict[str, str]:
        at, cached = self._titles
        if time.time() - at < 300 and cached:
            return cached
        r = await self.client.get(f"{self.base}/api/events")
        r.raise_for_status()
        t = {e["id"]: e["title"] for e in r.json()["items"]}
        self._titles = (time.time(), t)
        return t
