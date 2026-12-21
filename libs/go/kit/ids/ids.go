// Package ids: UUIDv7.
package ids

import (
	"crypto/sha256"
	"time"

	"github.com/google/uuid"
)

func New() string { return uuid.Must(uuid.NewV7()).String() }

// Deterministic은 seed처럼 여러 번 실행해도 같은 ID가 나와야 할 때 쓰는 UUIDv7 형식 ID.
// 앞 48비트는 주어진 시각(ms), 나머지는 name의 sha256.
func Deterministic(at time.Time, name string) string {
	h := sha256.Sum256([]byte(name))
	var u uuid.UUID
	ms := uint64(at.UnixMilli())
	for i := 0; i < 6; i++ {
		u[i] = byte(ms >> (40 - 8*i))
	}
	copy(u[6:], h[:10])
	u[6] = (u[6] & 0x0f) | 0x70
	u[8] = (u[8] & 0x3f) | 0x80
	return u.String()
}

func Valid(s string) bool {
	_, err := uuid.Parse(s)
	return err == nil && len(s) == 36
}
