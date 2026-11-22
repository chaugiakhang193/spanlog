package spanlog

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestReadableLineUsesTheOffsetOfTheHost(t *testing.T) {
	log, sink := newTestLogger(Options{})

	_, done := log.Start(context.Background(), "OrderService", "Handle")
	done(nil)

	// The offset is the third token of the readable line, between the clock
	// and the level.
	offset := strings.Fields(sink.seen[0].Lines[0])[2]
	_, seconds := time.Now().Zone()
	minutes := seconds / 60
	sign := "+"
	if minutes < 0 {
		sign = "-"
	}
	absolute := minutes
	if absolute < 0 {
		absolute = -absolute
	}
	want := fmt.Sprintf("%s%02d:%02d", sign, absolute/60, absolute%60)
	if offset != want {
		t.Errorf("offset = %q, want %q", offset, want)
	}
}

// synctest runs the test on a fake clock, and a sleep takes exactly its duration.
func TestSlowStartsAboveTheDefaultOf500(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		log, sink := newTestLogger(Options{})
		ctx := context.Background()
		for _, elapsed := range []time.Duration{500 * time.Millisecond, 501 * time.Millisecond} {
			_ = log.Call(ctx, "step", func(context.Context) error {
				time.Sleep(elapsed)
				return nil
			})
			query := log.StartQuery(ctx, "SELECT 1")
			time.Sleep(elapsed)
			query.End()
			handler := log.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
				time.Sleep(elapsed)
			}))
			handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/x", nil))
		}

		assertShapes(t, sink,
			"info call step | START",
			"info call step | DONE Nms",
			"debug query SELECT | START",
			"debug query SELECT | DONE Nms",
			"info GET /x | START",
			"info GET /x | DONE 200 Nms",
			"info call step | START",
			"warn call step | SLOW Nms",
			"debug query SELECT | START",
			"warn query SELECT | SLOW Nms",
			"info GET /x | START",
			"warn GET /x | SLOW 200 Nms",
		)
	})
}

func TestSummaryWarningNamesTheTarget(t *testing.T) {
	var warnings []string
	log, _ := newTestLogger(Options{Warn: func(message string) {
		warnings = append(warnings, message)
	}})

	_ = log.Call(context.Background(), "price.fetch", func(context.Context) error {
		return nil
	}, WithSummary(func() map[string]any { panic("broken") }))

	if len(warnings) != 1 || !strings.Contains(warnings[0], "spanlog summary failed for price.fetch:") {
		t.Errorf("warnings = %q", warnings)
	}
}
