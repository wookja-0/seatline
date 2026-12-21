// Package kafkax: franz-go 래퍼. 이벤트 공통 형식(envelope), traceparent 헤더 전파, 컨슈머 메트릭.
package kafkax

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/twmb/franz-go/pkg/kgo"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/trace"

	"seatline/kit/ids"
	"seatline/kit/kst"
)

// Envelope: { id, type, source, time, version, data } (docs/events.md)
type Envelope struct {
	ID      string          `json:"id"`
	Type    string          `json:"type"`
	Source  string          `json:"source"`
	Time    string          `json:"time"`
	Version int             `json:"version"`
	Data    json.RawMessage `json:"data"`
}

func NewEnvelope(typ, source string, data any) (Envelope, error) {
	b, err := json.Marshal(data)
	if err != nil {
		return Envelope{}, err
	}
	return Envelope{ID: ids.New(), Type: typ, Source: source, Time: kst.Format(kst.Now()), Version: 1, Data: b}, nil
}

type headerCarrier struct{ r *kgo.Record }

func (c headerCarrier) Get(k string) string {
	for _, h := range c.r.Headers {
		if h.Key == k {
			return string(h.Value)
		}
	}
	return ""
}
func (c headerCarrier) Set(k, v string) {
	for i, h := range c.r.Headers {
		if h.Key == k {
			c.r.Headers[i].Value = []byte(v)
			return
		}
	}
	c.r.Headers = append(c.r.Headers, kgo.RecordHeader{Key: k, Value: []byte(v)})
}
func (c headerCarrier) Keys() []string {
	ks := make([]string, 0, len(c.r.Headers))
	for _, h := range c.r.Headers {
		ks = append(ks, h.Key)
	}
	return ks
}

// Inject는 ctx의 traceparent와 content-type 헤더를 레코드에 넣는다.
func Inject(ctx context.Context, r *kgo.Record) {
	headerCarrier{r}.Set("content-type", "application/json")
	otel.GetTextMapPropagator().Inject(ctx, headerCarrier{r})
}

// Extract는 레코드 헤더의 traceparent로 ctx를 만든다.
func Extract(ctx context.Context, r *kgo.Record) context.Context {
	return otel.GetTextMapPropagator().Extract(ctx, headerCarrier{r})
}

var _ propagation.TextMapCarrier = headerCarrier{}

// ---- 컨슈머 ---------------------------------------------------------------

type Result string

const (
	OK        Result = "ok"
	Duplicate Result = "skipped_duplicate"
	Failed    Result = "error"
)

type ConsumerMetrics struct {
	events *prometheus.CounterVec
	dur    *prometheus.HistogramVec
}

func NewConsumerMetrics(reg prometheus.Registerer) *ConsumerMetrics {
	m := &ConsumerMetrics{
		events: prometheus.NewCounterVec(prometheus.CounterOpts{Name: "kafka_consumer_events_total", Help: "처리한 이벤트"}, []string{"topic", "result"}),
		dur:    prometheus.NewHistogramVec(prometheus.HistogramOpts{Name: "kafka_consumer_processing_seconds", Help: "이벤트 처리 시간"}, []string{"topic"}),
	}
	reg.MustRegister(m.events, m.dur)
	return m
}

// Handler는 레코드 하나를 처리한다. 오류면 Retries번까지 백오프로 다시 시도한 뒤 건너뛴다(로그·메트릭 error).
type Handler func(ctx context.Context, r *kgo.Record) (Result, error)

type Consumer struct {
	Client  *kgo.Client
	Log     *slog.Logger
	Metrics *ConsumerMetrics
	Handle  Handler
	Retries int
	// Group이 비어 있으면 커밋하지 않는다(처음부터 읽는 직접 소비).
	Group string
}

func (c *Consumer) Run(ctx context.Context) {
	tracer := otel.Tracer("kafkax")
	for {
		fs := c.Client.PollFetches(ctx)
		if ctx.Err() != nil {
			return
		}
		fs.EachError(func(t string, p int32, err error) {
			c.Log.WarnContext(ctx, "kafka fetch error", "topic", t, "partition", p, "err", err.Error())
		})
		fs.EachRecord(func(r *kgo.Record) {
			rctx := Extract(ctx, r)
			rctx, span := tracer.Start(rctx, "consume "+r.Topic, trace.WithSpanKind(trace.SpanKindConsumer),
				trace.WithAttributes(attribute.String("messaging.destination.name", r.Topic)))
			start := time.Now()
			res, err := c.Handle(rctx, r)
			for i := 0; err != nil && i < c.Retries && ctx.Err() == nil; i++ {
				time.Sleep(time.Duration(200*(1<<i)) * time.Millisecond)
				res, err = c.Handle(rctx, r)
			}
			if err != nil {
				res = Failed
				c.Log.ErrorContext(rctx, "event handling failed", "topic", r.Topic, "offset", r.Offset, "err", err.Error())
				span.RecordError(err)
			}
			c.Metrics.events.WithLabelValues(r.Topic, string(res)).Inc()
			c.Metrics.dur.WithLabelValues(r.Topic).Observe(time.Since(start).Seconds())
			span.End()
		})
		if c.Group != "" {
			if err := c.Client.CommitUncommittedOffsets(ctx); err != nil && ctx.Err() == nil {
				c.Log.WarnContext(ctx, "kafka commit failed", "err", err.Error())
			}
		}
	}
}
