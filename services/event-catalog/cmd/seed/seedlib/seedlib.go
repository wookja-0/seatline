// Package seedlib: catalog seed (cmd/seed 와 통합 테스트가 같이 쓴다)
package seedlib

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"seatline/event-catalog/internal/store"
	"seatline/kit/kst"
	"seatline/kit/seeddata"
)

type beginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

func Seed(ctx context.Context, db beginner, now time.Time) error {
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := store.New(tx)
	for _, ev := range seeddata.Events(now) {
		sd, _ := time.ParseInLocation("2006-01-02", ev.StartDate, kst.Loc)
		ed, _ := time.ParseInLocation("2006-01-02", ev.EndDate, kst.Loc)
		if err := q.UpsertEvent(ctx, store.UpsertEventParams{ID: ev.ID, Title: ev.Title, TitleEn: ev.TitleEn, Genre: ev.Genre, Venue: ev.Venue,
			StartDate: sd, EndDate: ed, AgeRating: ev.AgeRating, RunningMinutes: int32(ev.RunningMinutes), IntermissionMinutes: int32(ev.IntermissionMinutes),
			OpenAt: ev.OpenAt, PosterColor: ev.PosterColor, PosterMotif: ev.PosterMotif, Featured: ev.Featured}); err != nil {
			return err
		}
		for _, g := range ev.Grades {
			if err := q.UpsertGradePrice(ctx, store.UpsertGradePriceParams{EventID: ev.ID, Grade: g.Grade, Price: int32(g.Price)}); err != nil {
				return err
			}
		}
		for _, sh := range ev.Shows {
			if err := q.UpsertShow(ctx, store.UpsertShowParams{ID: sh.ID, EventID: ev.ID, StartsAt: sh.StartsAt}); err != nil {
				return err
			}
			if n, err := q.CountSeats(ctx, sh.ID); err != nil {
				return err
			} else if n == 1000 {
				continue
			}
			rows := [][]any{}
			for _, s := range seeddata.Seats(sh.ID) {
				rows = append(rows, []any{s.ID, s.ShowID, s.Zone, s.Row, s.No, s.Grade})
			}
			if _, err := tx.Exec(ctx, "DELETE FROM seats WHERE show_id = $1", sh.ID); err != nil {
				return err
			}
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"seats"}, []string{"id", "show_id", "zone", "row", "no", "grade"}, pgx.CopyFromRows(rows)); err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}
