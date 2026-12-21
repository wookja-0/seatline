-- RV11 초과 판매 검사: 같은 좌석이 CONFIRMED 예약 2건 이상에 들어 있으면 그 좌석을 출력(0행이어야 한다)
SELECT rs.seat_id, count(*) AS confirmed
FROM reservation_seats rs
JOIN reservations r ON r.id = rs.reservation_id
WHERE r.status = 'CONFIRMED'
GROUP BY rs.seat_id
HAVING count(*) > 1;
