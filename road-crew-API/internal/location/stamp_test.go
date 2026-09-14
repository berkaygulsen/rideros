package location

import (
	"testing"
	"time"
)

func TestStampForRejectsAClockWeCannotBelieve(t *testing.T) {
	now := time.Date(2026, 9, 14, 12, 0, 0, 0, time.UTC)

	cases := []struct {
		name   string
		client time.Time
		want   time.Time
	}{
		{"missing", time.Time{}, now},
		{"a fix queued while out of signal is still the rider's own time",
			now.Add(-20 * time.Second), now.Add(-20 * time.Second)},
		{"a clock running fast would otherwise read as permanently online",
			now.Add(10 * time.Minute), now},
		{"a clock running slow would otherwise grey out a rider who is there",
			now.Add(-10 * time.Minute), now},
		{"just inside the skew window is believed",
			now.Add(-MaxClockSkew + time.Second), now.Add(-MaxClockSkew + time.Second)},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := stampFor(c.client, now); !got.Equal(c.want) {
				t.Fatalf("stampFor(%v) = %v, want %v", c.client, got, c.want)
			}
		})
	}
}

func TestOnlineWindowIsInsideTheSkewWeAllow(t *testing.T) {
	// If a believable clock could be staler than the online window, a rider
	// could be filed as offline the moment their fix arrived.
	if MaxClockSkew <= OnlineWindow {
		t.Fatalf("MaxClockSkew %v must exceed OnlineWindow %v", MaxClockSkew, OnlineWindow)
	}
}
