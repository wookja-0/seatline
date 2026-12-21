//go:build integration

package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpg "github.com/testcontainers/testcontainers-go/modules/postgres"

	"seatline/kit/authn"
	"seatline/kit/dbx"
	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/kit/seeddata"
	"seatline/reservation/cmd/seed/seedlib"
	"seatline/reservation/db"
	"seatline/reservation/internal/api"
	"seatline/reservation/internal/catalogclient"
	"seatline/reservation/internal/reservation"
	"seatline/reservation/internal/store"
)

var (
	fakePayments = &paymentsStub{confirming: map[string]bool{}}
	pool         *pgxpool.Pool
	svc          *reservation.Service
	srv          *httptest.Server
	evs          []seeddata.Event
	now0         = time.Date(2026, 12, 18, 10, 0, 0, 0, kst.Loc)
)

// 가짜 event-catalog 내부 API(seeddata 기준)
func fakeCatalog() *httptest.Server {
	seats := map[string]catalogclient.Seat{}
	shows := map[string]catalogclient.Show{}
	for _, e := range evs {
		price := map[string]int{}
		for _, g := range e.Grades {
			price[g.Grade] = g.Price
		}
		for _, sh := range e.Shows {
			shows[sh.ID] = catalogclient.Show{ShowID: sh.ID, EventID: e.ID, EventTitle: e.Title, Venue: e.Venue, StartsAt: kst.Format(sh.StartsAt)}
			for _, s := range seeddata.Seats(sh.ID) {
				seats[sh.ID+"/"+s.ID] = catalogclient.Seat{SeatID: s.ID, ShowID: sh.ID, Grade: s.Grade, Price: price[s.Grade], Zone: s.Zone, Row: s.Row, No: s.No}
			}
		}
	}
	r := chi.NewRouter()
	r.Get("/internal/shows/{id}", func(w http.ResponseWriter, r *http.Request) {
		if s, ok := shows[chi.URLParam(r, "id")]; ok {
			httpx.JSON(w, 200, s)
			return
		}
		httpx.JSON(w, 404, nil)
	})
	r.Get("/internal/shows/{id}/seats/{seatId}", func(w http.ResponseWriter, r *http.Request) {
		if s, ok := seats[chi.URLParam(r, "id")+"/"+chi.URLParam(r, "seatId")]; ok {
			httpx.JSON(w, 200, s)
			return
		}
		httpx.JSON(w, 404, nil)
	})
	return httptest.NewServer(r)
}

func TestMain(m *testing.M) {
	ctx := context.Background()
	pg, err := tcpg.Run(ctx, "postgres:17", tcpg.WithDatabase("reservation_db"), tcpg.BasicWaitStrategies())
	must(err)
	url, _ := pg.ConnectionString(ctx, "sslmode=disable")
	must(dbx.Migrate(ctx, url, db.Migrations, "migrations"))
	pool, err = dbx.Open(ctx, url, 60)
	must(err)
	evs = seeddata.Events(now0)
	n, err := seedlib.Seed(ctx, pool, now0)
	must(err)
	if n != 1000 {
		panic("매진 공연 SOLD 1000석이어야 함")
	}
	if n, _ = seedlib.Seed(ctx, pool, now0); n != 0 {
		panic("seed 재실행은 아무것도 바꾸지 않아야 함")
	}
	cat := fakeCatalog()
	log := logx.NewWriter(io.Discard, "reservation")
	reg := httpx.Registry()
	svc = &reservation.Service{Pool: pool, Catalog: catalogclient.New(cat.URL), Log: log, M: reservation.NewMetrics(reg),
		Cfg: reservation.Config{HoldTTL: 5 * time.Minute, MaxSeats: 4, MaxPaymentFailures: 3}, Now: kst.Now, Payments: fakePayments}
	r := chi.NewRouter()
	r.Use(httpx.Middleware("reservation", log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, nil)
	testAuth := func(next http.Handler) http.Handler { // 테스트용: X-Test-User 를 JWT sub 로
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			u := r.Header.Get("X-Test-User")
			if u == "" {
				httpx.JSON(w, 401, map[string]any{"error": httpx.ErrUnauthorized})
				return
			}
			next.ServeHTTP(w, r.WithContext(authn.WithClaims(r.Context(), authn.Claims{Sub: u})))
		})
	}
	(&api.API{S: svc, Log: log, Auth: testAuth}).Routes(r)
	srv = httptest.NewServer(r)
	code := m.Run()
	srv.Close()
	cat.Close()
	_ = testcontainers.TerminateContainer(pg)
	os.Exit(code)
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func call(t *testing.T, method, path, user string, body any, out any) int {
	t.Helper()
	var b io.Reader
	if body != nil {
		j, _ := json.Marshal(body)
		b = bytes.NewReader(j)
	}
	req, _ := http.NewRequest(method, srv.URL+path, b)
	if user != "" {
		req.Header.Set("X-Test-User", user)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if out != nil {
		_ = json.NewDecoder(resp.Body).Decode(out)
	}
	return resp.StatusCode
}

type errBody struct {
	Error struct {
		Code    string
		Details map[string]any
	}
}

func seat(show int, zone, row string, no int) seeddata.Seat {
	for _, s := range seeddata.Seats(evs[0].Shows[show].ID) {
		if s.Zone == zone && s.Row == row && s.No == no {
			return s
		}
	}
	panic("no seat")
}

func TestRV1_HoldSnapshotAndOutbox(t *testing.T) {
	user := ids.New()
	show := evs[0].Shows[0].ID
	a, b := seat(0, "A", "A", 1), seat(0, "A", "D", 1) // VIP 132,000 + R 99,000
	var v reservation.View
	before := time.Now()
	if c := call(t, "POST", "/api/reservations", user, map[string]any{"showId": show, "seatIds": []string{a.ID, b.ID}}, &v); c != 201 {
		t.Fatalf("status %d", c)
	}
	if v.Status != "HELD" || v.Amount != 231000 || len(v.Seats) != 2 || v.EventTitle != "겨울 재즈 나이트" || !strings.HasPrefix(v.Code, "R-") {
		t.Fatalf("%+v", v)
	}
	exp, _ := time.Parse(kst.Layout, v.HoldExpiresAt)
	if d := exp.Sub(before); d < 4*time.Minute+50*time.Second || d > 5*time.Minute+10*time.Second || !strings.HasSuffix(v.HoldExpiresAt, "+09:00") {
		t.Fatalf("holdExpiresAt %s", v.HoldExpiresAt)
	}
	q := store.New(pool)
	st, _ := q.GetSeatStates(context.Background(), []string{a.ID, b.ID})
	for _, s := range st {
		if s.State != "HELD" || s.Version != 1 || *s.ReservationID != v.ID {
			t.Fatalf("seat %+v", s)
		}
	}
	var topics []string
	rows, _ := pool.Query(context.Background(), `SELECT topic FROM outbox WHERE key = ANY($1) ORDER BY created_at, topic`, []string{a.ID, b.ID, v.ID})
	for rows.Next() {
		var tp string
		_ = rows.Scan(&tp)
		topics = append(topics, tp)
	}
	if strings.Join(topics, ",") != "event.seats,event.seats,reservation.held" {
		t.Fatalf("outbox %v", topics)
	}
}

func TestRV2_ConcurrentSameSeat(t *testing.T) {
	s := seat(0, "B", "D", 9)
	var wg sync.WaitGroup
	codes := make([]int, 50)
	errs := make([]string, 50)
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var e errBody
			codes[i] = call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": []string{s.ID}}, &e)
			errs[i] = e.Error.Code
		}()
	}
	wg.Wait()
	ok := 0
	for i, c := range codes {
		switch {
		case c == 201:
			ok++
		case c == 409 && errs[i] == "SEAT_NOT_AVAILABLE":
		default:
			t.Fatalf("예상 밖 응답 %d %s", c, errs[i])
		}
	}
	if ok != 1 {
		t.Fatalf("성공 %d건(1건이어야 함)", ok)
	}
	var n int
	_ = pool.QueryRow(context.Background(), `SELECT count(*) FROM reservation_seats WHERE seat_id = $1`, s.ID).Scan(&n)
	if n != 1 {
		t.Fatalf("좌석이 예약 %d건에 들어감", n)
	}
}

func TestRV3_ActiveHoldExists(t *testing.T) {
	user := ids.New()
	show := evs[0].Shows[1].ID
	var first reservation.View
	call(t, "POST", "/api/reservations", user, map[string]any{"showId": show, "seatIds": []string{seat(1, "C", "A", 1).ID}}, &first)
	var e errBody
	if c := call(t, "POST", "/api/reservations", user, map[string]any{"showId": show, "seatIds": []string{seat(1, "C", "A", 2).ID}}, &e); c != 409 || e.Error.Code != "ACTIVE_HOLD_EXISTS" || e.Error.Details["reservationId"] != first.ID {
		t.Fatalf("%d %+v", c, e)
	}
	// 다른 회차는 가능
	if c := call(t, "POST", "/api/reservations", user, map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": []string{seat(0, "C", "A", 2).ID}}, nil); c != 201 {
		t.Fatalf("다른 회차 %d", c)
	}
}

func TestRV4_TooManySeats(t *testing.T) {
	var five []string
	for i := 1; i <= 5; i++ {
		five = append(five, seat(0, "C", "J", i).ID)
	}
	var e errBody
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": five}, &e); c != 400 || e.Error.Code != "TOO_MANY_SEATS" {
		t.Fatalf("%d %+v", c, e)
	}
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": five[:4]}, nil); c != 201 {
		t.Fatalf("4석 %d", c)
	}
}

func TestSEC2_OtherUsersReservation(t *testing.T) {
	owner, other := ids.New(), ids.New()
	var v reservation.View
	call(t, "POST", "/api/reservations", owner, map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": []string{seat(0, "A", "J", 14).ID}}, &v)
	var e errBody
	if c := call(t, "GET", "/api/reservations/"+v.ID, other, nil, &e); c != 403 || e.Error.Code != "FORBIDDEN" {
		t.Fatalf("다른 사용자 조회 %d %+v", c, e)
	}
	var list struct{ Items []reservation.View }
	call(t, "GET", "/api/reservations", other, nil, &list)
	if len(list.Items) != 0 {
		t.Fatal("다른 사용자 목록에 보임")
	}
	if c := call(t, "GET", "/api/reservations/"+v.ID, owner, nil, nil); c != 200 {
		t.Fatalf("본인 %d", c)
	}
	if c := call(t, "GET", "/api/reservations/"+v.ID, "", nil, nil); c != 401 {
		t.Fatalf("토큰 없음 %d", c)
	}
}

func TestSoldOutAndValidation(t *testing.T) {
	var e errBody
	sold := seeddata.Seats(evs[3].Shows[0].ID)[0]
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[3].Shows[0].ID, "seatIds": []string{sold.ID}}, &e); c != 409 || e.Error.Code != "SEAT_NOT_AVAILABLE" {
		t.Fatalf("매진 좌석 %d %+v", c, e)
	}
	// 다른 회차의 좌석 ID
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[0].Shows[1].ID, "seatIds": []string{seat(0, "A", "B", 3).ID}}, &e); c != 409 {
		t.Fatalf("다른 회차 좌석 %d", c)
	}
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": []string{}}, &e); c != 400 || e.Error.Code != "VALIDATION_FAILED" {
		t.Fatalf("빈 좌석 %d", c)
	}
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": "x", "seatIds": []string{"y"}, "extra": 1}, &e); c != 400 {
		t.Fatalf("모르는 필드 %d", c)
	}
}
