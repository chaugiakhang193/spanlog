package spanlog

import (
	"testing"
	"time"
)

// An empty string in scope or method counts as absent. The line then belongs to no
// frame.
func TestAnEmptyMethodLeavesTheFrameOutOfTheLine(t *testing.T) {
	rendered := Render(Event{
		Time:    time.Date(2026, 10, 24, 14, 15, 3, 0, time.UTC),
		Service: "shop",
		ReqID:   "7f3a9c",
		Scope:   "OrderService",
		Action:  ActionCall,
		Target:  "InventoryService.Reserve",
		Phase:   PhaseStart,
	}, RenderOptions{UTCOffsetMinutes: 420})

	if rendered.Msg != "call InventoryService.Reserve | START" {
		t.Errorf("msg = %q", rendered.Msg)
	}
	want := "2026-10-24 21:15:03.000 +07:00 INFO  [shop] req=7f3a9c call InventoryService.Reserve | START"
	if rendered.Lines[0] != want {
		t.Errorf("line = %q, want %q", rendered.Lines[0], want)
	}
}
