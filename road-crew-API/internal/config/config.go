package config

import (
	"fmt"
	"os"
	"sort"
	"strings"
	"time"
)

type Config struct {
	HTTPAddr           string
	LogFormat          string
	LogLevel           string
	AutoMigrate        bool
	JoinBaseURL        string
	WebOrigins         []string
	DatabaseURL        string
	RedisURL           string
	SupabaseURL        string
	SupabaseJWTSecret  string
	SupabaseJWTAud     string
	AuthAllowHS256     bool
	LiveKitWSURL       string
	LiveKitHTTPURL     string
	LiveKitAPIKey      string
	LiveKitAPISecret   string
	LiveKitTokenTTL    time.Duration
	ExpoPushURL        string
	SupabaseServiceKey string
	MediaBucket        string
	RevenueCatAPIBase  string
	RevenueCatAPIKey   string
	RevenueCatWebhook  string
	RevenueCatProduct  string
}

func Load() (Config, error) {
	ttl, err := parseDuration(env("LIVEKIT_TOKEN_TTL", "15m"))
	if err != nil {
		return Config{}, fmt.Errorf("LIVEKIT_TOKEN_TTL: %w", err)
	}

	cfg := Config{
		HTTPAddr:    env("HTTP_ADDR", ":8080"),
		LogFormat:   env("LOG_FORMAT", "text"),
		LogLevel:    env("LOG_LEVEL", "info"),
		AutoMigrate: env("AUTO_MIGRATE", "true") == "true",
		JoinBaseURL: strings.TrimRight(env("JOIN_BASE_URL", "https://rideros.com.tr"), "/"),
		// Browser origins allowed to read the public ride preview.
		WebOrigins:        splitList(env("WEB_ORIGINS", "https://rideros.com.tr,https://www.rideros.com.tr")),
		DatabaseURL:       os.Getenv("DATABASE_URL"),
		RedisURL:          env("REDIS_URL", "redis://localhost:6379/0"),
		SupabaseURL:       strings.TrimRight(os.Getenv("SUPABASE_URL"), "/"),
		SupabaseJWTSecret: os.Getenv("SUPABASE_JWT_SECRET"),
		SupabaseJWTAud:    env("SUPABASE_JWT_AUD", "authenticated"),
		AuthAllowHS256:    env("AUTH_ALLOW_HS256", "false") == "true",
		LiveKitWSURL:      env("LIVEKIT_WS_URL", "ws://localhost:7880"),
		LiveKitHTTPURL:    os.Getenv("LIVEKIT_HTTP_URL"),
		LiveKitAPIKey:     os.Getenv("LIVEKIT_API_KEY"),
		LiveKitAPISecret:  os.Getenv("LIVEKIT_API_SECRET"),
		LiveKitTokenTTL:   ttl,
		ExpoPushURL:       os.Getenv("EXPO_PUSH_URL"),
		// Optional: without it club photo uploads are refused and the app
		// hides the button. Everything else works.
		SupabaseServiceKey: os.Getenv("SUPABASE_SERVICE_KEY"),
		MediaBucket:        env("MEDIA_BUCKET", "club-media"),
		// Optional: without the API key every Pro gate still holds and plans
		// are granted by hand, which is how the field test runs.
		RevenueCatAPIBase: os.Getenv("REVENUECAT_API_BASE"),
		RevenueCatAPIKey:  os.Getenv("REVENUECAT_API_KEY"),
		RevenueCatWebhook: os.Getenv("REVENUECAT_WEBHOOK_SECRET"),
		RevenueCatProduct: env("REVENUECAT_ENTITLEMENT", "pro"),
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
		"DATABASE_URL":       c.DatabaseURL,
		"REDIS_URL":          c.RedisURL,
		"LIVEKIT_API_KEY":    c.LiveKitAPIKey,
		"LIVEKIT_API_SECRET": c.LiveKitAPISecret,
		"LIVEKIT_WS_URL":     c.LiveKitWSURL,
	}
	if c.AuthAllowHS256 {
		required["SUPABASE_JWT_SECRET"] = c.SupabaseJWTSecret
	} else {
		// Without HS256 the only way to verify tokens is the project JWKS.
		required["SUPABASE_URL"] = c.SupabaseURL
	}
	var missing []string
	for name, val := range required {
		if strings.TrimSpace(val) == "" {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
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

func splitList(v string) []string {
	parts := strings.Split(v, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, strings.TrimSuffix(p, "/"))
		}
	}
	return out
}
