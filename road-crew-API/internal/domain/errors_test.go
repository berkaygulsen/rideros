package domain

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"
)

func TestErrorWrapsKind(t *testing.T) {
	err := fmt.Errorf("join: %w", E(ErrConflict, ReasonRideFull, "ride is full"))
	if !errors.Is(err, ErrConflict) {
		t.Fatal("expected ErrConflict")
	}
	if got := ReasonOf(err); got != ReasonRideFull {
		t.Fatalf("reason = %q", got)
	}
	if got := E(ErrConflict, ReasonRideFull, "ride is full").Error(); got != "conflict: ride is full" {
		t.Fatalf("message = %q", got)
	}
}

func TestOptionalUnmarshal(t *testing.T) {
	var body struct {
		A Optional[string] `json:"a"`
		B Optional[string] `json:"b"`
		C Optional[string] `json:"c"`
	}
	if err := json.Unmarshal([]byte(`{"a":"x","b":null}`), &body); err != nil {
		t.Fatal(err)
	}
	if !body.A.Set || body.A.Value == nil || *body.A.Value != "x" {
		t.Fatalf("a = %+v", body.A)
	}
	if !body.B.Set || body.B.Value != nil {
		t.Fatalf("b = %+v", body.B)
	}
	if body.C.Set {
		t.Fatalf("c = %+v", body.C)
	}
}
