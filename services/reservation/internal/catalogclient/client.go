// Package catalogclient: event-catalog 내부 API(/internal/shows/*) 호출. 회차 정보는 바뀌지 않으므로 메모리 캐시.
package catalogclient

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"seatline/kit/httpx"
)

type Seat struct {
	SeatID string `json:"seatId"`
	ShowID string `json:"showId"`
	Grade  string `json:"grade"`
	Price  int    `json:"price"`
	Zone   string `json:"zone"`
	Row    string `json:"row"`
	No     int    `json:"no"`
}

type Show struct {
	ShowID     string `json:"showId"`
	EventID    string `json:"eventId"`
	EventTitle string `json:"eventTitle"`
	Venue      string `json:"venue"`
	StartsAt   string `json:"startsAt"`
	OpenAt     string `json:"openAt"`
}

var ErrNotFound = fmt.Errorf("catalog: not found")

type Client struct {
	Base string
	HTTP *http.Client

	mu    sync.RWMutex
	shows map[string]Show
}

func New(base string) *Client {
	return &Client{Base: base, HTTP: httpx.Client(3 * time.Second), shows: map[string]Show{}}
}

func (c *Client) get(ctx context.Context, path string, out any) error {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, c.Base+path, nil)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == 404:
		return ErrNotFound
	case resp.StatusCode != 200:
		return fmt.Errorf("catalog %s: status %d", path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) Show(ctx context.Context, showID string) (Show, error) {
	c.mu.RLock()
	s, ok := c.shows[showID]
	c.mu.RUnlock()
	if ok {
		return s, nil
	}
	if err := c.get(ctx, "/internal/shows/"+showID, &s); err != nil {
		return Show{}, err
	}
	c.mu.Lock()
	c.shows[showID] = s
	c.mu.Unlock()
	return s, nil
}

// Seats는 좌석 정보를 병렬로 가져온다(최대 4석).
func (c *Client) Seats(ctx context.Context, showID string, seatIDs []string) ([]Seat, error) {
	out := make([]Seat, len(seatIDs))
	errs := make([]error, len(seatIDs))
	var wg sync.WaitGroup
	for i, id := range seatIDs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = c.get(ctx, "/internal/shows/"+showID+"/seats/"+id, &out[i])
		}()
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}
