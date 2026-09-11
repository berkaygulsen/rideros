package config

import (
	"strings"
	"testing"
)

func setBase(t *testing.T) {
	t.Helper()
	t.Setenv("DATABASE_URL", "postgres://x")
	t.Setenv("LIVEKIT_API_KEY", "k")
	t.Setenv("LIVEKIT_API_SECRET", "s")
	t.Setenv("SUPABASE_URL", "")
	t.Setenv("SUPABASE_JWT_SECRET", "")
	t.Setenv("AUTH_ALLOW_HS256", "")
}

func TestRequiresJWKSByDefault(t *testing.T) {
	setBase(t)
	t.Setenv("SUPABASE_JWT_SECRET", "secret")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "SUPABASE_URL") {
		t.Fatalf("want SUPABASE_URL required, got %v", err)
	}
}

func TestHS256NeedsSecret(t *testing.T) {
	setBase(t)
	t.Setenv("AUTH_ALLOW_HS256", "true")
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "SUPABASE_JWT_SECRET") {
		t.Fatalf("want SUPABASE_JWT_SECRET required, got %v", err)
	}
}

func TestDefaults(t *testing.T) {
	setBase(t)
	t.Setenv("SUPABASE_URL", "https://proj.supabase.co/")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AuthAllowHS256 {
		t.Fatal("HS256 must be off by default")
	}
	if cfg.SupabaseURL != "https://proj.supabase.co" {
		t.Fatalf("SupabaseURL = %q", cfg.SupabaseURL)
	}
	if cfg.LiveKitTokenTTL.Minutes() != 15 {
		t.Fatalf("ttl = %s", cfg.LiveKitTokenTTL)
	}
}
