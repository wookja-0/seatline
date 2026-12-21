// Package seeddata: seed 공연·회차·좌석(docs/data-model.md "seed"). ID는 결정적 UUIDv7이라
// catalog·reservation seed가 서로 호출하지 않고 같은 seat_id를 만든다.
package seeddata

import (
	"fmt"
	"math"
	"time"

	"seatline/kit/ids"
	"seatline/kit/kst"
)

var epoch = time.Date(2026, 12, 1, 0, 0, 0, 0, kst.Loc)

type Grade struct {
	Grade string
	Price int
}

type Show struct {
	ID       string
	StartsAt time.Time
}

type Event struct {
	No                  int
	ID                  string
	Title, TitleEn      string
	Genre, Venue        string
	StartDate, EndDate  string // YYYY-MM-DD
	AgeRating           string
	RunningMinutes      int
	IntermissionMinutes int
	OpenAt              time.Time
	PosterColor         string
	PosterMotif         string
	Featured            bool
	SoldOut             bool // seed가 전 좌석 SOLD
	Grades              []Grade
	Shows               []Show
}

type Seat struct {
	ID, ShowID, Zone, Row, Grade string
	No                           int
}

func at(y int, m time.Month, d, hh, mm int) time.Time {
	return time.Date(y, m, d, hh, mm, 0, 0, kst.Loc)
}

func prices(s int) []Grade {
	r := func(x float64) int { return int(math.Round(x/1000)) * 1000 }
	return []Grade{{"VIP", r(float64(s) * 12 / 7)}, {"R", r(float64(s) * 9 / 7)}, {"S", s}}
}

// Events는 seed 공연 8개. now(KST)는 SOON 공연의 오픈 시각 계산에 쓴다(실행일 + N일 20:00).
func Events(now time.Time) []Event {
	day := func(n int) time.Time {
		d := now.In(kst.Loc).AddDate(0, 0, n)
		return time.Date(d.Year(), d.Month(), d.Day(), 20, 0, 0, 0, kst.Loc)
	}
	opened := at(2026, 12, 1, 20, 0)
	evs := []Event{
		{No: 1, Title: "겨울 재즈 나이트", TitleEn: "WINTER\nJAZZ NIGHT", Genre: "콘서트", Venue: "한강아트홀", StartDate: "2027-01-16", EndDate: "2027-01-17",
			AgeRating: "8세 이상", RunningMinutes: 120, IntermissionMinutes: 15, OpenAt: opened, PosterColor: "#1B2559", PosterMotif: "rings", Featured: true,
			Grades: []Grade{{"VIP", 132000}, {"R", 99000}, {"S", 77000}},
			Shows:  []Show{{StartsAt: at(2027, 1, 16, 19, 30)}, {StartsAt: at(2027, 1, 17, 17, 0)}}},
		{No: 2, Title: "시간을 건너는 편지", TitleEn: "LETTERS\nACROSS TIME", Genre: "뮤지컬", Venue: "남산 씨어터", StartDate: "2027-02-03", EndDate: "2027-03-29",
			AgeRating: "8세 이상", RunningMinutes: 150, IntermissionMinutes: 20, OpenAt: day(7), PosterColor: "#FEC84B", PosterMotif: "stripes",
			Grades: prices(66000), Shows: []Show{{StartsAt: at(2027, 2, 3, 19, 30)}}},
		{No: 3, Title: "인디 록 페스티벌 2027", TitleEn: "INDIE ROCK\nFEST 27", Genre: "페스티벌", Venue: "난지 한강공원", StartDate: "2027-05-22", EndDate: "2027-05-23",
			AgeRating: "12세 이상", RunningMinutes: 480, IntermissionMinutes: 0, OpenAt: day(14), PosterColor: "#D92D20", PosterMotif: "sun",
			Grades: prices(132000), Shows: []Show{{StartsAt: at(2027, 5, 22, 13, 0)}}},
		{No: 4, Title: "신년 오케스트라 갈라", TitleEn: "NEW YEAR\nGALA", Genre: "클래식", Venue: "서울 콘서트홀", StartDate: "2027-01-01", EndDate: "2027-01-01",
			AgeRating: "8세 이상", RunningMinutes: 110, IntermissionMinutes: 15, OpenAt: opened, PosterColor: "#101318", PosterMotif: "strings", SoldOut: true,
			Grades: prices(50000), Shows: []Show{{StartsAt: at(2027, 1, 1, 17, 0)}}},
		{No: 5, Title: "오후 네 시의 방", TitleEn: "THE ROOM\nAT 4 PM", Genre: "연극", Venue: "대학로 소극장 2관", StartDate: "2026-12-18", EndDate: "2027-01-31",
			AgeRating: "13세 이상", RunningMinutes: 100, IntermissionMinutes: 0, OpenAt: opened, PosterColor: "#EDE7DA", PosterMotif: "arch",
			Grades: prices(45000), Shows: []Show{{StartsAt: at(2027, 1, 9, 16, 0)}}},
		{No: 6, Title: "어쿠스틱 라이브 투어", TitleEn: "ACOUSTIC\nLIVE TOUR", Genre: "콘서트", Venue: "부산 문화회관", StartDate: "2027-02-14", EndDate: "2027-02-14",
			AgeRating: "8세 이상", RunningMinutes: 110, IntermissionMinutes: 0, OpenAt: opened, PosterColor: "#0E5C4F", PosterMotif: "rings",
			Grades: prices(88000), Shows: []Show{{StartsAt: at(2027, 2, 14, 18, 0)}}},
		{No: 7, Title: "달빛 정거장", TitleEn: "MOONLIGHT\nSTATION", Genre: "뮤지컬", Venue: "충무 아트센터", StartDate: "2027-03-10", EndDate: "2027-05-02",
			AgeRating: "8세 이상", RunningMinutes: 160, IntermissionMinutes: 20, OpenAt: opened, PosterColor: "#4A2B8F", PosterMotif: "arch",
			Grades: prices(70000), Shows: []Show{{StartsAt: at(2027, 3, 10, 19, 30)}}},
		{No: 8, Title: "시티팝 리바이벌", TitleEn: "CITY POP\nREVIVAL", Genre: "콘서트", Venue: "올림픽홀", StartDate: "2027-01-30", EndDate: "2027-01-31",
			AgeRating: "8세 이상", RunningMinutes: 120, IntermissionMinutes: 0, OpenAt: day(2), PosterColor: "#F9D5CF", PosterMotif: "stripes",
			Grades: prices(99000), Shows: []Show{{StartsAt: at(2027, 1, 30, 19, 0)}}},
	}
	for i := range evs {
		e := &evs[i]
		e.ID = ids.Deterministic(epoch.Add(time.Duration(e.No)*time.Minute), fmt.Sprintf("event-%d", e.No))
		for j := range e.Shows {
			e.Shows[j].ID = ids.Deterministic(epoch.Add(time.Duration(e.No)*time.Minute+time.Duration(j+1)*time.Second), fmt.Sprintf("show-%d-%d", e.No, j+1))
		}
	}
	return evs
}

// 1층 A·B·C 구역 A–J행 14석(A–C VIP, D–G R, H–J S), 2층 A–T행 29석(S). 회차당 1,000석.
var floor1Rows = []string{"A", "B", "C", "D", "E", "F", "G", "H", "I", "J"}

func floor1Grade(row string) string {
	switch {
	case row <= "C":
		return "VIP"
	case row <= "G":
		return "R"
	default:
		return "S"
	}
}

func Seats(showID string) []Seat {
	out := make([]Seat, 0, 1000)
	base := epoch.Add(24 * time.Hour)
	add := func(zone, row string, no int, grade string) {
		id := ids.Deterministic(base.Add(time.Duration(len(out))*time.Millisecond), fmt.Sprintf("%s/%s/%s/%d", showID, zone, row, no))
		out = append(out, Seat{ID: id, ShowID: showID, Zone: zone, Row: row, No: no, Grade: grade})
	}
	for _, zone := range []string{"A", "B", "C"} {
		for _, row := range floor1Rows {
			for no := 1; no <= 14; no++ {
				add(zone, row, no, floor1Grade(row))
			}
		}
	}
	for r := 0; r < 20; r++ {
		for no := 1; no <= 29; no++ {
			add("2F", string(rune('A'+r)), no, "S")
		}
	}
	return out
}
