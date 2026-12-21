// Package api: reservation HTTP 핸들러(docs/api.md "reservation").
package api

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"

	"seatline/kit/authn"
	"seatline/kit/httpx"
	"seatline/reservation/internal/reservation"
)

type API struct {
	S    *reservation.Service
	Log  *slog.Logger
	Auth func(http.Handler) http.Handler
}

func (a *API) Routes(r chi.Router) {
	r.Group(func(r chi.Router) {
		r.Use(a.Auth)
		r.Post("/api/reservations", a.create)
		r.Get("/api/reservations", a.list)
		r.Get("/api/reservations/{id}", a.get)
		r.Delete("/api/reservations/{id}", a.cancel)
	})
}

type createReq struct {
	ShowID  string   `json:"showId"`
	SeatIDs []string `json:"seatIds"`
}

func user(r *http.Request) string {
	c, _ := authn.FromContext(r.Context())
	return c.Sub
}

func (a *API) create(w http.ResponseWriter, r *http.Request) {
	var req createReq
	if err := httpx.Decode(r, &req); err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	v, err := a.S.Hold(r.Context(), user(r), req.ShowID, req.SeatIDs, r.Header.Get("X-Admission-Token"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	a.Log.InfoContext(r.Context(), "reservation held", "reservation_id", v.ID, "event_id", v.EventID, "status", v.Status)
	httpx.JSON(w, 201, v)
}

func (a *API) list(w http.ResponseWriter, r *http.Request) {
	items, err := a.S.List(r.Context(), user(r), r.URL.Query().Get("status"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, map[string]any{"items": items, "nextCursor": nil})
}

func (a *API) get(w http.ResponseWriter, r *http.Request) {
	v, err := a.S.Get(r.Context(), user(r), chi.URLParam(r, "id"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, v)
}

func (a *API) cancel(w http.ResponseWriter, r *http.Request) {
	v, err := a.S.Cancel(r.Context(), user(r), chi.URLParam(r, "id"), r.Header.Get("Authorization"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	a.Log.InfoContext(r.Context(), "reservation cancel requested", "reservation_id", v.ID, "reason", v.Reason)
	httpx.JSON(w, 200, v)
}
