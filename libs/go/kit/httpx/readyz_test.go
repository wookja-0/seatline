package httpx_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"seatline/kit/httpx"
)

// SV1: readyz는 의존성이 하나라도 실패하면 503, 모두 정상이면 200. healthz·metrics는 항상 200.
// SV2: 없는 경로는 { error: { code: NOT_FOUND } }.
func TestSV1_ReadyzReflectsDependencies(t *testing.T) {
	dbOK := true
	r := chi.NewRouter()
	httpx.Mount(r, httpx.Registry(), map[string]httpx.Check{
		"db": func(context.Context) error {
			if dbOK {
				return nil
			}
			return errors.New("down")
		},
		"redis": func(context.Context) error { return nil },
	})
	get := func(p string) (int, map[string]any) {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, p, nil))
		var b map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &b)
		return w.Code, b
	}
	if c, _ := get("/readyz"); c != 200 {
		t.Fatalf("정상일 때 readyz %d", c)
	}
	dbOK = false
	c, b := get("/readyz")
	if c != 503 || b["status"] != "unavailable" || b["checks"].(map[string]any)["db"] != false || b["checks"].(map[string]any)["redis"] != true {
		t.Fatalf("db 장애 시 readyz %d %v", c, b)
	}
	for _, p := range []string{"/healthz", "/metrics"} {
		if c, _ := get(p); c != 200 {
			t.Fatalf("%s 는 의존 장애와 무관하게 200이어야 한다: %d", p, c)
		}
	}
	c, b = get("/nope")
	if c != 404 || b["error"].(map[string]any)["code"] != "NOT_FOUND" {
		t.Fatalf("404 형식 %d %v", c, b)
	}
}
