package pg

import (
	"testing"
	"time"
)

func TestPG7_FaultConfig(t *testing.T) {
	var slept time.Duration
	seq := []float64{0.1, 0.5, 0.29, 0.31}
	i := 0
	f := Fault{FailRate: 0.3, Latency: 1500 * time.Millisecond, Sleep: func(d time.Duration) { slept += d },
		Rand: func() float64 { v := seq[i%len(seq)]; i++; return v }}
	got := []bool{f.Apply(), f.Apply(), f.Apply(), f.Apply()}
	want := []bool{true, false, true, false}
	for k := range want {
		if got[k] != want[k] {
			t.Fatalf("실패율 0.3 결과 %v", got)
		}
	}
	if slept != 6*time.Second {
		t.Fatalf("지연 합계 %v", slept)
	}
	if (Fault{}).Apply() {
		t.Fatal("기본값은 실패 없음")
	}
	if !(Fault{FailRate: 1}).Apply() {
		t.Fatal("실패율 1은 항상 실패")
	}
}
