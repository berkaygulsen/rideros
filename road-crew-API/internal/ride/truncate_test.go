package ride

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestTruncateRunesNeverSplitsALetter(t *testing.T) {
	// "ş" is two bytes, so a 200-byte cut lands mid-letter for this note.
	note := strings.Repeat("a", maxSOSNote-1) + "şşş"
	got := truncateRunes(note, maxSOSNote)

	if !utf8.ValidString(got) {
		t.Fatalf("truncated note is not valid UTF-8: %q", got)
	}
	if len(got) > maxSOSNote {
		t.Fatalf("len(got) = %d, want <= %d", len(got), maxSOSNote)
	}
	if want := strings.Repeat("a", maxSOSNote-1); got != want {
		t.Fatalf("got %q, want the whole letters that fit", got)
	}
}

func TestTruncateRunesLeavesShortNotesAlone(t *testing.T) {
	note := "Kaza yaptım, Şile yolu 12. km"
	if got := truncateRunes(note, maxSOSNote); got != note {
		t.Fatalf("got %q, want it untouched", got)
	}
}
