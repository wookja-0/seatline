// Package paymentclient: 취소 전 진행 중(CONFIRMING) 결제 확인. payment 공개 API를 사용자 토큰으로 메시 안에서 부른다.
package paymentclient

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"seatline/kit/httpx"
)

type Client struct {
	Base string
	HTTP *http.Client
}

func New(base string) *Client { return &Client{Base: base, HTTP: httpx.Client(3 * time.Second)} }

func (c *Client) Confirming(ctx context.Context, reservationID, bearer string) (bool, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, c.Base+"/api/payments?reservationId="+url.QueryEscape(reservationID), nil)
	req.Header.Set("Authorization", bearer)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return false, fmt.Errorf("payment status %d", resp.StatusCode)
	}
	var body struct {
		Items []struct {
			Status string `json:"status"`
		} `json:"items"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return false, err
	}
	for _, p := range body.Items {
		if p.Status == "CONFIRMING" {
			return true, nil
		}
	}
	return false, nil
}
