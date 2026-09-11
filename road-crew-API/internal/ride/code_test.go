package ride

import (
	"strings"
	"testing"
)

func TestRandomCode(t *testing.T) {
	code, err := RandomCode()
	if err != nil {
		t.Fatal(err)
	}
	if len(code) != 6 {
		t.Fatalf("len = %d", len(code))
	}
	for _, c := range code {
		if !strings.ContainsRune(codeAlphabet, c) {
			t.Fatalf("invalid char %q", c)
		}
	}
}

func TestRandomInviteToken(t *testing.T) {
	tok, err := RandomInviteToken()
	if err != nil {
		t.Fatal(err)
	}
	if len(tok) != 64 {
		t.Fatalf("len = %d", len(tok))
	}
}
