// Package catalog: 공연·회차·좌석 조회와 좌석 상태 캐시.
package catalog

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"seatline/event-catalog/internal/store"
	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kst"
)

type SeatInfo struct {
	ID, Zone, Row, Grade string
	No                   int
}

type Service struct {
	Q     *store.Queries
	Cache *Cache
	Log   *slog.Logger
	Now   func() time.Time

	layoutMu sync.RWMutex
	layout   map[string][]SeatInfo // showId → 좌석 배치(바뀌지 않으므로 메모리 캐시)
}

func New(q *store.Queries, c *Cache, log *slog.Logger) *Service {
	return &Service{Q: q, Cache: c, Log: log, Now: kst.Now, layout: map[string][]SeatInfo{}}
}

var Genres = []string{"콘서트", "뮤지컬", "연극", "클래식", "페스티벌"}

// Status: openAt > now → SOON, 모든 회차 잔여 0 → SOLDOUT, 그 밖 OPEN (C7)
func Status(openAt, now time.Time, totalLeft int) string {
	switch {
	case openAt.After(now):
		return "SOON"
	case totalLeft == 0:
		return "SOLDOUT"
	default:
		return "OPEN"
	}
}

type Event struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	TitleEn     string `json:"titleEn"`
	Genre       string `json:"genre"`
	Venue       string `json:"venue"`
	StartDate   string `json:"startDate"`
	EndDate     string `json:"endDate"`
	PriceFrom   int    `json:"priceFrom"`
	Status      string `json:"status"`
	OpenAt      string `json:"openAt"`
	PosterColor string `json:"posterColor"`
	PosterMotif string `json:"posterMotif"`
	Featured    bool   `json:"featured"`
}

type GradePrice struct {
	Grade string `json:"grade"`
	Price int    `json:"price"`
}

type ShowSummary struct {
	ID       string         `json:"id"`
	StartsAt string         `json:"startsAt"`
	Left     map[string]int `json:"left"`
	Total    map[string]int `json:"total"`
	SoldOut  bool           `json:"soldOut"`
}

type EventDetail struct {
	Event
	AgeRating           string        `json:"ageRating"`
	RunningMinutes      int           `json:"runningMinutes"`
	IntermissionMinutes int           `json:"intermissionMinutes"`
	Grades              []GradePrice  `json:"grades"`
	Shows               []ShowSummary `json:"shows"`
}

type Filter struct {
	Genre    string
	Featured bool
	Status   string
}

func date(t time.Time) string { return t.Format("2006-01-02") }

func (s *Service) seatsOf(ctx context.Context, showID string) ([]SeatInfo, error) {
	s.layoutMu.RLock()
	l, ok := s.layout[showID]
	s.layoutMu.RUnlock()
	if ok {
		return l, nil
	}
	rows, err := s.Q.ListSeatsByShow(ctx, showID)
	if err != nil {
		return nil, err
	}
	l = make([]SeatInfo, len(rows))
	for i, r := range rows {
		l[i] = SeatInfo{ID: r.ID, Zone: r.Zone, Row: r.Row, No: int(r.No), Grade: r.Grade}
	}
	if len(l) > 0 {
		s.layoutMu.Lock()
		s.layout[showID] = l
		s.layoutMu.Unlock()
	}
	return l, nil
}

func totals(seats []SeatInfo) map[string]int {
	t := map[string]int{"VIP": 0, "R": 0, "S": 0}
	for _, s := range seats {
		t[s.Grade]++
	}
	return t
}

func sum(m map[string]int) int {
	n := 0
	for _, v := range m {
		n += v
	}
	return n
}

func (s *Service) toEvent(e store.Event, prices []GradePrice, left int) Event {
	from := 0
	for _, p := range prices {
		if from == 0 || p.Price < from {
			from = p.Price
		}
	}
	return Event{ID: e.ID, Title: e.Title, TitleEn: e.TitleEn, Genre: e.Genre, Venue: e.Venue,
		StartDate: date(e.StartDate), EndDate: date(e.EndDate), PriceFrom: from,
		Status: Status(e.OpenAt, s.Now(), left), OpenAt: kst.Format(e.OpenAt),
		PosterColor: e.PosterColor, PosterMotif: e.PosterMotif, Featured: e.Featured}
}

func (s *Service) List(ctx context.Context, f Filter) ([]Event, error) {
	evs, err := s.Q.ListEvents(ctx)
	if err != nil {
		return nil, err
	}
	gps, err := s.Q.ListGradePrices(ctx)
	if err != nil {
		return nil, err
	}
	shows, err := s.Q.ListShows(ctx)
	if err != nil {
		return nil, err
	}
	prices := map[string][]GradePrice{}
	for _, g := range gps {
		prices[g.EventID] = append(prices[g.EventID], GradePrice{g.Grade, int(g.Price)})
	}
	showIDs := make([]string, len(shows))
	byEvent := map[string][]string{}
	for i, sh := range shows {
		showIDs[i] = sh.ID
		byEvent[sh.EventID] = append(byEvent[sh.EventID], sh.ID)
	}
	left, err := s.Cache.Left(ctx, showIDs)
	if err != nil {
		return nil, err
	}
	out := []Event{}
	for _, e := range evs {
		n := 0
		for _, id := range byEvent[e.ID] {
			n += sum(left[id])
		}
		ev := s.toEvent(e, prices[e.ID], n)
		if f.Genre != "" && ev.Genre != f.Genre || f.Featured && !ev.Featured || f.Status != "" && ev.Status != f.Status {
			continue
		}
		out = append(out, ev)
	}
	return out, nil
}

func (s *Service) Detail(ctx context.Context, id string) (EventDetail, error) {
	if !ids.Valid(id) {
		return EventDetail{}, httpx.ErrNotFound
	}
	e, err := s.Q.GetEvent(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return EventDetail{}, httpx.ErrNotFound
	} else if err != nil {
		return EventDetail{}, err
	}
	gps, err := s.Q.ListGradePricesByEvent(ctx, id)
	if err != nil {
		return EventDetail{}, err
	}
	shows, err := s.Q.ListShowsByEvent(ctx, id)
	if err != nil {
		return EventDetail{}, err
	}
	prices := make([]GradePrice, len(gps))
	for i, g := range gps {
		prices[i] = GradePrice{g.Grade, int(g.Price)}
	}
	showIDs := make([]string, len(shows))
	for i, sh := range shows {
		showIDs[i] = sh.ID
	}
	left, err := s.Cache.Left(ctx, showIDs)
	if err != nil {
		return EventDetail{}, err
	}
	d := EventDetail{AgeRating: e.AgeRating, RunningMinutes: int(e.RunningMinutes), IntermissionMinutes: int(e.IntermissionMinutes),
		Grades: prices, Shows: []ShowSummary{}}
	n := 0
	for _, sh := range shows {
		seats, err := s.seatsOf(ctx, sh.ID)
		if err != nil {
			return EventDetail{}, err
		}
		l := map[string]int{"VIP": left[sh.ID]["VIP"], "R": left[sh.ID]["R"], "S": left[sh.ID]["S"]}
		n += sum(l)
		d.Shows = append(d.Shows, ShowSummary{ID: sh.ID, StartsAt: kst.Format(sh.StartsAt), Left: l, Total: totals(seats), SoldOut: sum(l) == 0})
	}
	d.Event = s.toEvent(e, prices, n)
	return d, nil
}

type SeatView struct {
	No     int    `json:"no"`
	SeatID string `json:"seatId"`
	State  string `json:"state"`
}

type RowView struct {
	Name  string     `json:"name"`
	Grade string     `json:"grade"`
	Seats []SeatView `json:"seats"`
}

type ZoneView struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Left int    `json:"left"`
}

type SeatMap struct {
	ShowID string     `json:"showId"`
	Zone   string     `json:"zone"`
	Rows   []RowView  `json:"rows"`
	Zones  []ZoneView `json:"zones"`
}

var zones = []ZoneView{{ID: "A", Name: "1층 A구역"}, {ID: "B", Name: "1층 B구역"}, {ID: "C", Name: "1층 C구역"}, {ID: "2F", Name: "2층"}}

func (s *Service) Seats(ctx context.Context, showID, zone string) (SeatMap, error) {
	if !ids.Valid(showID) {
		return SeatMap{}, httpx.ErrNotFound
	}
	if zone == "" {
		zone = "A"
	}
	valid := false
	for _, z := range zones {
		valid = valid || z.ID == zone
	}
	if !valid {
		return SeatMap{}, httpx.ErrValidation.With("fields", map[string]string{"zone": "A, B, C, 2F 중 하나"})
	}
	seats, err := s.seatsOf(ctx, showID)
	if err != nil {
		return SeatMap{}, err
	}
	if len(seats) == 0 {
		return SeatMap{}, httpx.ErrNotFound
	}
	states, err := s.Cache.States(ctx, showID)
	if err != nil {
		return SeatMap{}, err
	}
	m := SeatMap{ShowID: showID, Zone: zone, Rows: []RowView{}, Zones: make([]ZoneView, len(zones))}
	copy(m.Zones, zones)
	zi := map[string]int{"A": 0, "B": 1, "C": 2, "2F": 3}
	for _, st := range seats {
		state := states[st.ID]
		if state == "" {
			state = "AVAILABLE"
		}
		if state == "AVAILABLE" {
			m.Zones[zi[st.Zone]].Left++
		}
		if st.Zone != zone {
			continue
		}
		if n := len(m.Rows); n == 0 || m.Rows[n-1].Name != st.Row {
			m.Rows = append(m.Rows, RowView{Name: st.Row, Grade: st.Grade})
		}
		r := &m.Rows[len(m.Rows)-1]
		r.Seats = append(r.Seats, SeatView{No: st.No, SeatID: st.ID, State: state})
	}
	return m, nil
}

type InternalSeat struct {
	SeatID string `json:"seatId"`
	ShowID string `json:"showId"`
	Grade  string `json:"grade"`
	Price  int    `json:"price"`
	Zone   string `json:"zone"`
	Row    string `json:"row"`
	No     int    `json:"no"`
}

func (s *Service) InternalSeat(ctx context.Context, showID, seatID string) (InternalSeat, error) {
	if !ids.Valid(showID) || !ids.Valid(seatID) {
		return InternalSeat{}, httpx.ErrNotFound
	}
	r, err := s.Q.GetSeatWithPrice(ctx, store.GetSeatWithPriceParams{ShowID: showID, ID: seatID})
	if errors.Is(err, pgx.ErrNoRows) {
		return InternalSeat{}, httpx.ErrNotFound
	} else if err != nil {
		return InternalSeat{}, err
	}
	return InternalSeat{SeatID: r.ID, ShowID: r.ShowID, Grade: r.Grade, Price: int(r.Price), Zone: r.Zone, Row: r.Row, No: int(r.No)}, nil
}

type InternalShow struct {
	ShowID     string `json:"showId"`
	EventID    string `json:"eventId"`
	EventTitle string `json:"eventTitle"`
	Venue      string `json:"venue"`
	StartsAt   string `json:"startsAt"`
	OpenAt     string `json:"openAt"`
}

func (s *Service) InternalShow(ctx context.Context, showID string) (InternalShow, error) {
	if !ids.Valid(showID) {
		return InternalShow{}, httpx.ErrNotFound
	}
	r, err := s.Q.GetShow(ctx, showID)
	if errors.Is(err, pgx.ErrNoRows) {
		return InternalShow{}, httpx.ErrNotFound
	} else if err != nil {
		return InternalShow{}, err
	}
	return InternalShow{ShowID: r.ID, EventID: r.EventID, EventTitle: r.Title, Venue: r.Venue, StartsAt: kst.Format(r.StartsAt), OpenAt: kst.Format(r.OpenAt)}, nil
}

// RebuildCache는 모든 회차를 AVAILABLE로 초기화하고 ready 표시를 남긴다. 이후 event.seats를 처음부터 다시 읽어 복원한다.
func (s *Service) RebuildCache(ctx context.Context) error {
	shows, err := s.Q.ListShows(ctx)
	if err != nil {
		return err
	}
	n := 0
	for _, sh := range shows {
		seats, err := s.seatsOf(ctx, sh.ID)
		if err != nil {
			return err
		}
		if len(seats) == 0 { // seed 진행 중: 좌석이 생기면 InitMissing이 초기화
			continue
		}
		if err := s.Cache.InitShow(ctx, sh.ID, seats); err != nil {
			return err
		}
		n++
	}
	s.Log.InfoContext(ctx, "seat cache initialized", "shows", n)
	return s.Cache.MarkReady(ctx)
}

// MissingShows는 좌석이 있는데 캐시에 없는 회차(캐시 초기화 뒤 seed로 생긴 회차).
func (s *Service) MissingShows(ctx context.Context) ([]string, error) {
	shows, err := s.Q.ListShows(ctx)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, sh := range shows {
		n, err := s.Cache.R.Exists(ctx, leftKey(sh.ID)).Result()
		if err != nil {
			return nil, err
		}
		if n == 1 {
			continue
		}
		seats, err := s.seatsOf(ctx, sh.ID)
		if err != nil {
			return nil, err
		}
		if len(seats) > 0 {
			out = append(out, sh.ID)
		}
	}
	return out, nil
}

// InitMissing은 빠진 회차만 초기화한다. 초기화했으면 true(호출자가 토픽을 처음부터 다시 읽는다).
func (s *Service) InitMissing(ctx context.Context) (bool, error) {
	missing, err := s.MissingShows(ctx)
	if err != nil || len(missing) == 0 {
		return false, err
	}
	for _, id := range missing {
		seats, err := s.seatsOf(ctx, id)
		if err != nil {
			return false, err
		}
		if err := s.Cache.InitShow(ctx, id, seats); err != nil {
			return false, err
		}
	}
	s.Log.InfoContext(ctx, "seat cache: 새 회차 초기화", "shows", len(missing))
	return true, nil
}
