package reservation

// API 응답 Reservation (docs/api.md)
type SeatRef struct {
	SeatID string `json:"seatId"`
	Zone   string `json:"zone"`
	Row    string `json:"row"`
	No     int    `json:"no"`
	Grade  string `json:"grade"`
	Price  int    `json:"price"`
}

type View struct {
	ID                 string    `json:"id"`
	Code               string    `json:"code"`
	ShowID             string    `json:"showId"`
	EventID            string    `json:"eventId"`
	EventTitle         string    `json:"eventTitle"`
	Venue              string    `json:"venue"`
	StartsAt           string    `json:"startsAt"`
	Seats              []SeatRef `json:"seats"`
	Amount             int       `json:"amount"`
	Status             string    `json:"status"`
	Reason             *string   `json:"reason"`
	HoldExpiresAt      string    `json:"holdExpiresAt"`
	PaymentFailures    int       `json:"paymentFailures"`
	LastPaymentFailure *string   `json:"lastPaymentFailure"`
	HeldAt             string    `json:"heldAt"`
	ConfirmedAt        *string   `json:"confirmedAt"`
	CancelledAt        *string   `json:"cancelledAt"`
}

// 이벤트 data (docs/events.md)
type HeldData struct {
	ReservationID string    `json:"reservationId"`
	Code          string    `json:"code"`
	UserID        string    `json:"userId"`
	ShowID        string    `json:"showId"`
	EventID       string    `json:"eventId"`
	EventTitle    string    `json:"eventTitle"`
	Seats         []SeatRef `json:"seats"`
	Amount        int       `json:"amount"`
	HoldExpiresAt string    `json:"holdExpiresAt"`
}

type SeatsData struct {
	ShowID  string `json:"showId"`
	SeatID  string `json:"seatId"`
	Zone    string `json:"zone"`
	Grade   string `json:"grade"`
	State   string `json:"state"`
	Version int    `json:"version"`
}
