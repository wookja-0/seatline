// Package api: event-catalog HTTP 핸들러(docs/api.md "event-catalog").
package api

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"

	"seatline/event-catalog/internal/catalog"
	"seatline/kit/httpx"
)

type API struct {
	S   *catalog.Service
	Log *slog.Logger
}

func (a *API) Routes(r chi.Router) {
	r.Get("/api/events", a.list)
	r.Get("/api/events/{id}", a.detail)
	r.Get("/api/shows/{id}/seats", a.seats)
	r.Get("/internal/shows/{id}", a.internalShow)
	r.Get("/internal/shows/{id}/seats/{seatId}", a.internalSeat)
}

func (a *API) list(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := catalog.Filter{Genre: q.Get("genre"), Featured: q.Get("featured") == "true", Status: q.Get("status")}
	switch f.Status {
	case "", "OPEN", "SOON", "SOLDOUT":
	default:
		httpx.Fail(w, r, a.Log, httpx.ErrValidation.With("fields", map[string]string{"status": "OPEN, SOON, SOLDOUT 중 하나"}))
		return
	}
	items, err := a.S.List(r.Context(), f)
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, map[string]any{"items": items, "nextCursor": nil})
}

func (a *API) detail(w http.ResponseWriter, r *http.Request) {
	d, err := a.S.Detail(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, d)
}

func (a *API) seats(w http.ResponseWriter, r *http.Request) {
	m, err := a.S.Seats(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("zone"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, m)
}

func (a *API) internalShow(w http.ResponseWriter, r *http.Request) {
	s, err := a.S.InternalShow(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, s)
}

func (a *API) internalSeat(w http.ResponseWriter, r *http.Request) {
	s, err := a.S.InternalSeat(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "seatId"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, s)
}
