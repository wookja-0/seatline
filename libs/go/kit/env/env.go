// Package env: 설정은 환경변수만. 필수 값이 없으면 이름을 로그로 남기고 즉시 종료(CF2).
package env

import (
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

type Reader struct {
	missing []string
	bad     []string
}

func (r *Reader) Required(name string) string {
	v := os.Getenv(name)
	if v == "" {
		r.missing = append(r.missing, name)
	}
	return v
}

func (r *Reader) String(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

func (r *Reader) Int(name string, def int) int {
	v := os.Getenv(name)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		r.bad = append(r.bad, name)
	}
	return n
}

func (r *Reader) Float(name string, def float64) float64 {
	v := os.Getenv(name)
	if v == "" {
		return def
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil {
		r.bad = append(r.bad, name)
	}
	return f
}

func (r *Reader) Bool(name string, def bool) bool {
	v := os.Getenv(name)
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		r.bad = append(r.bad, name)
	}
	return b
}

func (r *Reader) Duration(name string, def time.Duration) time.Duration {
	v := os.Getenv(name)
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		r.bad = append(r.bad, name)
	}
	return d
}

func (r *Reader) List(name, def string) []string {
	var out []string
	for _, s := range strings.Split(r.String(name, def), ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// Err는 누락·형식 오류가 있으면 오류를 돌려준다.
func (r *Reader) Err() error {
	if len(r.missing) == 0 && len(r.bad) == 0 {
		return nil
	}
	return fmt.Errorf("필수 환경변수 누락: %s; 형식 오류: %s", strings.Join(r.missing, ","), strings.Join(r.bad, ","))
}

// MustValid는 오류가 있으면 이름을 로그로 남기고 종료한다.
func (r *Reader) MustValid(log *slog.Logger) {
	if err := r.Err(); err != nil {
		log.Error(err.Error(), "missing", r.missing, "invalid", r.bad)
		os.Exit(1)
	}
}

func (r *Reader) Missing() []string { return r.missing }
