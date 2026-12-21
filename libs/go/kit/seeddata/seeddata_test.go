package seeddata

import (
	"testing"
	"time"

	"seatline/kit/kst"
)

// C2: 회차당 1,000석, VIP 126 · R 168 · S 706, 구역·행·번호 규칙
func TestC2_SeatLayout(t *testing.T) {
	seats := Seats("show-x")
	if len(seats) != 1000 {
		t.Fatalf("seats=%d", len(seats))
	}
	count := map[string]int{}
	ids := map[string]bool{}
	keys := map[string]bool{}
	for _, s := range seats {
		count[s.Grade]++
		ids[s.ID] = true
		keys[s.Zone+s.Row+string(rune(s.No))] = true
		if s.Zone == "2F" && (s.No < 1 || s.No > 29) || s.Zone != "2F" && (s.No < 1 || s.No > 14) {
			t.Fatalf("번호 범위: %+v", s)
		}
	}
	if count["VIP"] != 126 || count["R"] != 168 || count["S"] != 706 {
		t.Fatalf("등급 수 %v", count)
	}
	if len(ids) != 1000 || len(keys) != 1000 {
		t.Fatal("ID·좌석 키 중복")
	}
	if again := Seats("show-x"); again[500].ID != seats[500].ID {
		t.Fatal("결정적이지 않음")
	}
}

func TestC1_Events(t *testing.T) {
	evs := Events(time.Date(2026, 12, 18, 10, 0, 0, 0, kst.Loc))
	if len(evs) != 8 || len(evs[0].Shows) != 2 {
		t.Fatalf("공연 %d, 공연1 회차 %d", len(evs), len(evs[0].Shows))
	}
	if evs[0].Grades[0].Price != 132000 || evs[0].Grades[2].Price != 77000 {
		t.Fatal("공연1 가격")
	}
	if got := evs[1].OpenAt.Format("2006-01-02 15:04"); got != "2026-12-25 20:00" {
		t.Fatalf("공연2 오픈 %s", got)
	}
}
