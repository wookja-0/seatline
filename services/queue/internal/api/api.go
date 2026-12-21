// Package api: queue HTTP 핸들러(docs/api.md "queue")
package api

import (
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"

	"seatline/kit/authn"
	"seatline/kit/httpx"
	"seatline/queue/internal/queue"
)

type API struct {
	S    *queue.Service
	Log  *slog.Logger
	Auth func(http.Handler) http.Handler
}

func (a *API) Routes(r chi.Router) {
	r.Get("/api/queue/{showId}/stats", a.stats)
	r.Get("/internal/jwks", a.jwks)
	r.Get("/internal/admissions/{showId}/{userId}", a.admission)
	r.Group(func(r chi.Router) {
		r.Use(a.Auth)
		r.Post("/api/queue/{showId}/enter", a.enter)
		r.Get("/api/queue/{showId}/status", a.status)
		r.Delete("/api/queue/{showId}", a.leave)
	})
}

func user(r *http.Request) string { c, _ := authn.FromContext(r.Context()); return c.Sub }

func (a *API) enter(w http.ResponseWriter, r *http.Request) {
	res, err := a.S.Enter(r.Context(), chi.URLParam(r, "showId"), user(r))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, res)
}

func (a *API) status(w http.ResponseWriter, r *http.Request) {
	res, err := a.S.Status(r.Context(), chi.URLParam(r, "showId"), user(r))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, res)
}

func (a *API) leave(w http.ResponseWriter, r *http.Request) {
	if err := a.S.Leave(r.Context(), chi.URLParam(r, "showId"), user(r)); err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	w.WriteHeader(204)
}

func (a *API) stats(w http.ResponseWriter, r *http.Request) {
	res, err := a.S.Stats(r.Context(), chi.URLParam(r, "showId"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, res)
}

func (a *API) jwks(w http.ResponseWriter, _ *http.Request) { httpx.JSON(w, 200, a.S.Signer.JWKS()) }

func (a *API) admission(w http.ResponseWriter, r *http.Request) {
	res, err := a.S.Admission(r.Context(), chi.URLParam(r, "showId"), chi.URLParam(r, "userId"))
	if err != nil {
		httpx.Fail(w, r, a.Log, err)
		return
	}
	httpx.JSON(w, 200, res)
}
