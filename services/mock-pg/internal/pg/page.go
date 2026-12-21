package pg

import (
	"embed"
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"seatline/kit/httpx"
)

//go:embed templates/checkout.html
var tplFS embed.FS

var tpl = template.Must(template.ParseFS(tplFS, "templates/checkout.html"))

var methodNames = map[string]string{"card": "테스트 카드", "easy": "테스트 간편결제", "bank": "테스트 계좌"}

func won(n int) string {
	s := strconv.Itoa(n)
	out := ""
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			out += ","
		}
		out += string(c)
	}
	return out + "원"
}

type pageData struct {
	Active                                    bool
	SessionID, OrderID, OrderName, MethodName string
	AmountText, Clock                         string
	LeftSeconds                               int
}

func (s *Server) renderExpired(w http.ResponseWriter, status int) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = tpl.Execute(w, pageData{})
}

func (s *Server) checkoutPage(w http.ResponseWriter, r *http.Request) {
	x, err := s.Store.Session(r.Context(), chi.URLParam(r, "id"))
	if errors.Is(err, ErrNotFound) {
		s.renderExpired(w, 404)
		return
	} else if err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	if s.status(x) != "READY" {
		s.renderExpired(w, 410)
		return
	}
	left := int(x.ExpiresAt.Sub(s.Now()).Seconds())
	name := methodNames[x.Method]
	if name == "" {
		name = "테스트 카드"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = tpl.Execute(w, pageData{Active: true, SessionID: x.SessionID, OrderID: x.OrderID, OrderName: x.OrderName, MethodName: name,
		AmountText: won(x.Amount), Clock: fmt.Sprintf("%d:%02d", left/60, left%60), LeftSeconds: left})
}
