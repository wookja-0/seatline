// Package dbx: pgx 풀(트레이스 포함)과 goose 마이그레이션.
package dbx

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"time"

	"github.com/exaring/otelpgx"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

func Open(ctx context.Context, url string, maxConns int32) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	cfg.ConnConfig.Tracer = otelpgx.NewTracer()
	cfg.ConnConfig.RuntimeParams["timezone"] = "Asia/Seoul"
	if maxConns > 0 {
		cfg.MaxConns = maxConns
	}
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	return pgxpool.NewWithConfig(ctx, cfg)
}

// Migrate는 embed된 goose 마이그레이션을 적용한다(advisory lock으로 동시 실행 방지).
func Migrate(ctx context.Context, url string, fs embed.FS, dir string) error {
	db, err := sql.Open("pgx", url)
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1) // advisory lock과 마이그레이션이 같은 연결을 쓰게
	if _, err := db.ExecContext(ctx, "SELECT pg_advisory_lock(72708)"); err != nil {
		return fmt.Errorf("lock: %w", err)
	}
	defer db.ExecContext(context.Background(), "SELECT pg_advisory_unlock(72708)") //nolint:errcheck
	goose.SetBaseFS(fs)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	return goose.UpContext(ctx, db, dir)
}
