//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	tcpg "github.com/testcontainers/testcontainers-go/modules/postgres"
	tcredis "github.com/testcontainers/testcontainers-go/modules/redis"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/event-catalog/db"
	"seatline/event-catalog/internal/api"
	"seatline/event-catalog/internal/catalog"
	"seatline/event-catalog/internal/store"
	"seatline/kit/contract"
	"seatline/kit/dbx"
	"seatline/kit/httpx"
	"seatline/kit/kafkax"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/kit/seeddata"

	seed "seatline/event-catalog/cmd/seed/seedlib"
)

var (
	srv  *httptest.Server
	svc  *catalog.Service
	evs  []seeddata.Event
	rdb  *redis.Client
	now0 = time.Date(2026, 12, 18, 10, 0, 0, 0, kst.Loc)
)

func TestMain(m *testing.M) {
	ctx := context.Background()
	pg, err := tcpg.Run(ctx, "postgres:17", tcpg.WithDatabase("catalog_db"), tcpg.BasicWaitStrategies())
	must(err)
	rc, err := tcredis.Run(ctx, "redis:7.4-alpine")
	must(err)
	url, _ := pg.ConnectionString(ctx, "sslmode=disable")
	must(dbx.Migrate(ctx, url, db.Migrations, "migrations"))
	pool, err := dbx.Open(ctx, url, 5)
	must(err)
	must(seed.Seed(ctx, pool, now0))
	must(seed.Seed(ctx, pool, now0)) // 멱등
	ru, _ := rc.ConnectionString(ctx)
	opt, _ := redis.ParseURL(ru)
	rdb = redis.NewClient(opt)
	log := logx.NewWriter(io.Discard, "event-catalog")
	svc = catalog.New(store.New(pool), &catalog.Cache{R: rdb}, log)
	svc.Now = func() time.Time { return now0 }
	must(svc.RebuildCache(ctx))
	evs = seeddata.Events(now0)
	// 공연 4(SOLDOUT)는 seed가 reservation에서 SOLD로 발행한다. 여기서는 그 이벤트를 직접 반영한다.
	for _, s := range seeddata.Seats(evs[3].Shows[0].ID) {
		_, err := svc.Cache.Apply(ctx, s.ShowID, s.ID, "SOLD", 1, s.Grade)
		must(err)
	}
	r := chi.NewRouter()
	reg := httpx.Registry()
	r.Use(httpx.Middleware("event-catalog", log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, nil)
	(&api.API{S: svc, Log: log}).Routes(r)
	srv = httptest.NewServer(r)
	code := m.Run()
	srv.Close()
	_ = testcontainers.TerminateContainer(pg)
	_ = testcontainers.TerminateContainer(rc)
	os.Exit(code)
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func get(t *testing.T, path string, out any) int {
	t.Helper()
	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if out != nil {
		_ = json.NewDecoder(resp.Body).Decode(out)
	}
	return resp.StatusCode
}

func TestC1_SeedStatuses(t *testing.T) {
	var res struct{ Items []catalog.Event }
	get(t, "/api/events", &res)
	if len(res.Items) != 8 {
		t.Fatalf("공연 %d", len(res.Items))
	}
	cnt := map[string]int{}
	for _, e := range res.Items {
		cnt[e.Status]++
	}
	if cnt["OPEN"] != 4 || cnt["SOON"] != 3 || cnt["SOLDOUT"] != 1 {
		t.Fatalf("상태 %v", cnt)
	}
	var d catalog.EventDetail
	get(t, "/api/events/"+evs[0].ID, &d)
	if len(d.Shows) != 2 || d.Shows[0].StartsAt != "2027-01-16T19:30:00+09:00" {
		t.Fatalf("공연1 회차 %+v", d.Shows)
	}
}

func TestC3_EventFilters(t *testing.T) {
	var res struct{ Items []catalog.Event }
	get(t, "/api/events?genre=콘서트", &res)
	if len(res.Items) != 3 {
		t.Fatalf("콘서트 %d", len(res.Items))
	}
	for _, e := range res.Items {
		if e.Genre != "콘서트" {
			t.Fatal(e.Genre)
		}
	}
	get(t, "/api/events?featured=true", &res)
	if len(res.Items) != 1 || res.Items[0].Title != "겨울 재즈 나이트" || res.Items[0].PriceFrom != 77000 {
		t.Fatalf("featured %+v", res.Items)
	}
	get(t, "/api/events?status=SOON", &res)
	if len(res.Items) != 3 {
		t.Fatalf("SOON %d", len(res.Items))
	}
	get(t, "/api/events?status=SOLDOUT", &res)
	if len(res.Items) != 1 || res.Items[0].Title != "신년 오케스트라 갈라" {
		t.Fatalf("SOLDOUT %+v", res.Items)
	}
	get(t, "/api/events?genre=없는장르", &res)
	if len(res.Items) != 0 {
		t.Fatal("빈 결과여야 함")
	}
	if c := get(t, "/api/events?status=BAD", nil); c != 400 {
		t.Fatalf("잘못된 status %d", c)
	}
	if res.Items == nil {
		t.Fatal("items는 null이 아니라 빈 배열")
	}
}

func TestC4_SeatsByZone(t *testing.T) {
	show := evs[0].Shows[0].ID
	seats := seeddata.Seats(show)
	var b catalog.SeatMap
	get(t, "/api/shows/"+show+"/seats?zone=B", &b)
	if b.Zone != "B" || len(b.Rows) != 10 || b.Rows[0].Name != "A" || b.Rows[0].Grade != "VIP" || b.Rows[3].Grade != "R" || b.Rows[7].Grade != "S" {
		t.Fatalf("B구역 행 %+v", b.Rows)
	}
	if len(b.Rows[0].Seats) != 14 || b.Rows[0].Seats[0].No != 1 || b.Rows[0].Seats[0].State != "AVAILABLE" {
		t.Fatalf("좌석 %+v", b.Rows[0].Seats)
	}
	if len(b.Zones) != 4 || b.Zones[0].Left != 140 || b.Zones[3].Left != 580 {
		t.Fatalf("구역 잔여 %+v", b.Zones)
	}
	// B-D-9 을 HELD로 → 상태와 구역 잔여 반영
	var target seeddata.Seat
	for _, s := range seats {
		if s.Zone == "B" && s.Row == "D" && s.No == 9 {
			target = s
		}
	}
	if _, err := svc.Cache.Apply(context.Background(), show, target.ID, "HELD", 1, "R"); err != nil {
		t.Fatal(err)
	}
	get(t, "/api/shows/"+show+"/seats?zone=B", &b)
	if b.Rows[3].Seats[8].State != "HELD" || b.Zones[1].Left != 139 {
		t.Fatalf("HELD 반영 안 됨: %+v %+v", b.Rows[3].Seats[8], b.Zones[1])
	}
	var f2 catalog.SeatMap
	get(t, "/api/shows/"+show+"/seats?zone=2F", &f2)
	if len(f2.Rows) != 20 || len(f2.Rows[0].Seats) != 29 || f2.Rows[0].Grade != "S" {
		t.Fatalf("2층 %d행", len(f2.Rows))
	}
	if c := get(t, "/api/shows/"+show+"/seats?zone=Z", nil); c != 400 {
		t.Fatalf("잘못된 zone %d", c)
	}
	if c := get(t, "/api/shows/0193f000-0000-7000-8000-000000000000/seats", nil); c != 404 {
		t.Fatalf("없는 회차 %d", c)
	}
	// 되돌림
	_, _ = svc.Cache.Apply(context.Background(), show, target.ID, "AVAILABLE", 2, "R")
}

func record(show, seat, state, grade string, ver int64) *kgo.Record {
	env, _ := kafkax.NewEnvelope("event.seats", "reservation", catalog.SeatEvent{ShowID: show, SeatID: seat, Grade: grade, State: state, Version: ver})
	b, _ := json.Marshal(env)
	return &kgo.Record{Topic: "event.seats", Key: []byte(seat), Value: b}
}

func TestC5_SeatEventsVersioned(t *testing.T) {
	ctx := context.Background()
	show := evs[0].Shows[1].ID
	s := seeddata.Seats(show)[0] // A-A-1 VIP
	left := func() int { l, _ := svc.Cache.Left(ctx, []string{show}); return l[show]["VIP"] }
	before := left()
	if res, _ := svc.HandleSeat(ctx, record(show, s.ID, "HELD", "VIP", 1)); res != kafkax.OK {
		t.Fatal("HELD v1 반영 안 됨")
	}
	if res, _ := svc.HandleSeat(ctx, record(show, s.ID, "SOLD", "VIP", 2)); res != kafkax.OK {
		t.Fatal("SOLD v2 반영 안 됨")
	}
	if res, _ := svc.HandleSeat(ctx, record(show, s.ID, "HELD", "VIP", 1)); res != kafkax.Duplicate {
		t.Fatal("낮은 version이 무시되지 않음")
	}
	if res, _ := svc.HandleSeat(ctx, record(show, s.ID, "AVAILABLE", "VIP", 2)); res != kafkax.Duplicate {
		t.Fatal("같은 version이 무시되지 않음")
	}
	st, _ := svc.Cache.States(ctx, show)
	if st[s.ID] != "SOLD" || left() != before-1 {
		t.Fatalf("state %s left %d→%d", st[s.ID], before, left())
	}
	if res, _ := svc.HandleSeat(ctx, record(show, s.ID, "AVAILABLE", "VIP", 3)); res != kafkax.OK || left() != before {
		t.Fatal("AVAILABLE v3 후 잔여 복구 안 됨")
	}
	if res, _ := svc.HandleSeat(ctx, &kgo.Record{Topic: "event.seats", Value: []byte("not json")}); res != kafkax.Duplicate {
		t.Fatal("잘못된 메시지는 건너뜀")
	}
	// 캐시에 없는 회차의 이벤트는 반영하지 않는다(잔여 수가 음수로 깨지지 않게)
	if res, _ := svc.HandleSeat(ctx, record("0193f000-0000-7000-8000-00000000abcd", s.ID, "SOLD", "VIP", 1)); res != kafkax.Duplicate {
		t.Fatal("초기화 안 된 회차 이벤트가 반영됨")
	}
	if n, _ := rdb.Exists(ctx, "catalog:left:0193f000-0000-7000-8000-00000000abcd").Result(); n != 0 {
		t.Fatal("초기화 안 된 회차의 잔여 키가 생김")
	}
}

func TestInternalSeatAndShow(t *testing.T) {
	show := evs[0].Shows[0].ID
	s := seeddata.Seats(show)[0]
	var is catalog.InternalSeat
	if c := get(t, "/internal/shows/"+show+"/seats/"+s.ID, &is); c != 200 || is.Price != 132000 || is.Grade != "VIP" || is.Zone != "A" {
		t.Fatalf("%d %+v", c, is)
	}
	if c := get(t, "/internal/shows/"+evs[0].Shows[1].ID+"/seats/"+s.ID, nil); c != 404 {
		t.Fatalf("다른 회차 좌석 %d", c)
	}
	var sh catalog.InternalShow
	if c := get(t, "/internal/shows/"+show, &sh); c != 200 || sh.EventTitle != "겨울 재즈 나이트" || sh.Venue != "한강아트홀" {
		t.Fatalf("%d %+v", c, sh)
	}
}

func TestSV2_ErrorFormat(t *testing.T) {
	var e struct {
		Error struct{ Code, Message string }
	}
	if c := get(t, "/api/events/not-a-uuid", &e); c != 404 || e.Error.Code != "NOT_FOUND" || e.Error.Message == "" {
		t.Fatalf("%d %+v", c, e)
	}
	if c := get(t, "/nope", &e); c != 404 || e.Error.Code != "NOT_FOUND" {
		t.Fatalf("%d %+v", c, e)
	}
}

func TestSV4_KSTOffsets(t *testing.T) {
	var d catalog.EventDetail
	get(t, "/api/events/"+evs[0].ID, &d)
	if d.OpenAt[len(d.OpenAt)-6:] != "+09:00" || d.Shows[1].StartsAt != "2027-01-17T17:00:00+09:00" {
		t.Fatalf("%s %s", d.OpenAt, d.Shows[1].StartsAt)
	}
}

// K2: event.seats 예시를 컨슈머에 넣으면 오류 없이 처리(캐시에 없는 회차는 건너뜀)
func TestK2_SeatsExample(t *testing.T) {
	ex, err := contract.Examples(contract.RepoEventsDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.HandleSeat(context.Background(), &kgo.Record{Topic: "event.seats", Value: ex["event.seats"]}); err != nil {
		t.Fatal(err)
	}
}
