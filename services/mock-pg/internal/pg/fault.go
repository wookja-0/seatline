package pg

import (
	"math/rand/v2"
	"time"
)

// Fault: 승인 API의 장애 설정(CONFIRM_FAIL_RATE 0–1, CONFIRM_LATENCY_MS). PG7
type Fault struct {
	FailRate float64
	Latency  time.Duration
	Rand     func() float64
	Sleep    func(time.Duration)
}

func (f Fault) Apply() (fail bool) {
	if f.Latency > 0 {
		sleep := f.Sleep
		if sleep == nil {
			sleep = time.Sleep
		}
		sleep(f.Latency)
	}
	if f.FailRate <= 0 {
		return false
	}
	r := f.Rand
	if r == nil {
		r = rand.Float64
	}
	return r() < f.FailRate
}
