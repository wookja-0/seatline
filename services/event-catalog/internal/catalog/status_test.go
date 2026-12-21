package catalog

import (
	"testing"
	"time"
)

func TestC7_Status(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		name   string
		openAt time.Time
		left   int
		want   string
	}{
		{"오픈 전", now.Add(time.Minute), 1000, "SOON"},
		{"오픈 전이면 잔여 0이어도 SOON", now.Add(time.Hour), 0, "SOON"},
		{"오픈 시각 정각", now, 10, "OPEN"},
		{"오픈 후 잔여 있음", now.Add(-time.Hour), 1, "OPEN"},
		{"오픈 후 잔여 0", now.Add(-time.Hour), 0, "SOLDOUT"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Status(c.openAt, now, c.left); got != c.want {
				t.Fatalf("got %s want %s", got, c.want)
			}
		})
	}
}
