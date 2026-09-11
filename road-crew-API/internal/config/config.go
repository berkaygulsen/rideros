package config

import (
	"fmt"
	"os"
	"strings"
	"time"
)

type Config struct {
	HTTPAddr          string
	LogFormat         string
	LogLevel          string
	AutoMigrate       bool
	JoinBaseURL       string
	DatabaseURL       string
	RedisURL          string
	SupabaseURL       string
	SupabaseJWTSecret string
	SupabaseJWTAud    string
	LiveKitWSURL      string
	LiveKitHTTPURL    string
	LiveKitAPIKey     string
	LiveKitAPISecret  string
	LiveKitTokenTTL   time.Duration
}

func Load() (Config, error) {
	ttl, err := parseDuration(env("LIVEKIT_TOKEN_TTL", "1h"))
	if err != nil {
		return Config{}, fmt.Errorf("LIVEKIT_TOKEN_TTL: %w", err)
	}

	cfg := Config{
		HTTPAddr:          env("HTTP_ADDR", ":8080"),
		LogFormat:         env("LOG_FORMAT", "text"),
		LogLevel:          env("LOG_LEVEL", "info"),
		AutoMigrate:       env("AUTO_MIGRATE", "true") == "true",
		JoinBaseURL:       strings.TrimRight(env("JOIN_BASE_URL", "https://app.rideros.com"), "/"),
		DatabaseURL:       os.Getenv("DATABASE_URL"),
		RedisURL:          env("REDIS_URL", "redis://localhost:6379/0"),
		SupabaseURL:       strings.TrimRight(os.Getenv("SUPABASE_URL"), "/"),
		SupabaseJWTSecret: os.Getenv("SUPABASE_JWT_SECRET"),
		SupabaseJWTAud:    env("SUPABASE_JWT_AUD", "authenticated"),
		LiveKitWSURL:      env("LIVEKIT_WS_URL", "ws://localhost:7880"),
		LiveKitHTTPURL:    os.Getenv("LIVEKIT_HTTP_URL"),
		LiveKitAPIKey:     os.Getenv("LIVEKIT_API_KEY"),
		LiveKitAPISecret:  os.Getenv("LIVEKIT_API_SECRET"),
		LiveKitTokenTTL:   ttl,
	}

	if cfg.LiveKitHTTPURL == "" {
		cfg.LiveKitHTTPURL = wsToHTTP(cfg.LiveKitWSURL)
	}

	if err := cfg.validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func (c Config) validate() error {
	required := map[string]string{
		"DATABASE_URL":        c.DatabaseURL,
		"REDIS_URL":           c.RedisURL,
		"SUPABASE_JWT_SECRET": c.SupabaseJWTSecret,
		"LIVEKIT_API_KEY":     c.LiveKitAPIKey,
		"LIVEKIT_API_SECRET":  c.LiveKitAPISecret,
		"LIVEKIT_WS_URL":      c.LiveKitWSURL,
	}
	var missing []string
	for name, val := range required {
		if strings.TrimSpace(val) == "" {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("missing required env: %s", strings.Join(missing, ", "))
	}
	return nil
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func parseDuration(v string) (time.Duration, error) {
	d, err := time.ParseDuration(v)
	if err != nil {
		return 0, err
	}
	if d <= 0 {
		return 0, fmt.Errorf("must be > 0")
	}
	return d, nil
}

func wsToHTTP(u string) string {
	switch {
	case strings.HasPrefix(u, "wss://"):
		return "https://" + strings.TrimPrefix(u, "wss://")
	case strings.HasPrefix(u, "ws://"):
		return "http://" + strings.TrimPrefix(u, "ws://")
	default:
		return u
	}
}
