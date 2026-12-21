// Package kst: 모든 시각은 KST(+09:00) RFC3339 (docs/conventions.md).
package kst

import "time"

// Loc는 고정 오프셋 KST. tzdata 없는 distroless 이미지에서도 동작한다.
var Loc = time.FixedZone("KST", 9*60*60)

const Layout = "2006-01-02T15:04:05-07:00"

func Now() time.Time { return time.Now().In(Loc) }

func Format(t time.Time) string { return t.In(Loc).Format(Layout) }

// Ptr는 nil이면 nil, 아니면 포맷한 문자열 포인터(JSON null 처리용).
func Ptr(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := Format(*t)
	return &s
}
