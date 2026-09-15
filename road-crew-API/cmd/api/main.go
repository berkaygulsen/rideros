package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/redis/go-redis/v9"
	"github.com/road-crew/api/internal/account"
	"github.com/road-crew/api/internal/auth"
	"github.com/road-crew/api/internal/billing"
	"github.com/road-crew/api/internal/bus"
	"github.com/road-crew/api/internal/club"
	"github.com/road-crew/api/internal/config"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/history"
	httpx "github.com/road-crew/api/internal/http"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/media"
	"github.com/road-crew/api/internal/moderation"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/schedule"
	"github.com/road-crew/api/internal/user"
)

func main() {
	// --check-db verifies connectivity once and exits, so a deploy can test a
	// new DATABASE_URL without restarting the service into a crash loop (which
	// repeated failed logins until Supabase's pooler blocked us).
	checkDB := flag.Bool("check-db", false, "check database and redis connectivity, then exit")
	flag.Parse()

	_ = godotenv.Load()

	cfg, err := config.Load()
	if err != nil {
		slog.Error("config", "err", err)
		os.Exit(1)
	}

	log := newLogger(cfg.LogFormat, cfg.LogLevel)
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if *checkDB {
		os.Exit(checkConnectivity(ctx, log, cfg.DatabaseURL, cfg.RedisURL))
	}

	if cfg.AutoMigrate {
		if err := db.MigrateUp(cfg.DatabaseURL); err != nil {
			log.Error("migrate", "err", err)
			os.Exit(1)
		}
		log.Info("migrations applied")
	}

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Error("postgres", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	opt, err := redis.ParseURL(cfg.RedisURL)
	if err != nil {
		log.Error("redis url", "err", err)
		os.Exit(1)
	}
	rdb := redis.NewClient(opt)
	defer func() { _ = rdb.Close() }()

	lk := livekitx.New(cfg.LiveKitHTTPURL, cfg.LiveKitWSURL, cfg.LiveKitAPIKey, cfg.LiveKitAPISecret, cfg.LiveKitTokenTTL, livekitx.RoomOptions{
		EmptyTimeout:     10 * time.Minute,
		DepartureTimeout: 5 * time.Minute,
		MaxParticipants:  domain.MaxRideMembers,
	})
	users := user.New(pool)
	live := location.New(rdb)
	hist := history.New(pool, live, log)
	pusher := push.New(pool, cfg.ExpoPushURL, log)
	rides := ride.New(ride.Deps{
		Pool:        pool,
		Users:       users,
		Rooms:       lk,
		Live:        live,
		History:     hist,
		Push:        pusher,
		JoinBaseURL: cfg.JoinBaseURL,
		Log:         log,
	})
	accounts := account.New(pool, lk, log)
	events := bus.New(rdb)
	store := media.New(cfg.SupabaseURL, cfg.MediaBucket, cfg.SupabaseServiceKey)
	if store == nil {
		log.Warn("SUPABASE_SERVICE_KEY not set: club photo uploads are disabled")
	}
	clubs := club.New(club.Deps{
		Pool:        pool,
		Users:       users,
		Rides:       rides,
		Bus:         events,
		Push:        pusher,
		JoinBaseURL: cfg.JoinBaseURL,
		Log:         log,
	})

	mod := moderation.New(moderation.Deps{Pool: pool, Log: log})

	pay := billing.New(pool, billing.Config{
		APIBase:       cfg.RevenueCatAPIBase,
		APIKey:        cfg.RevenueCatAPIKey,
		WebhookSecret: cfg.RevenueCatWebhook,
		Entitlement:   cfg.RevenueCatProduct,
	}, log)
	if pay == nil {
		log.Warn("REVENUECAT_API_KEY not set: subscriptions are inert, grant Pro with SetUserPlan")
	}
	schedules := schedule.New(schedule.Deps{
		Pool:  pool,
		Users: users,
		Rides: rides,
		Clubs: clubAnnouncer{clubs},
		Push:  pusher,
		Log:   log,
	})
	go schedules.Run(ctx)

	verifier := auth.NewVerifier(cfg.SupabaseJWTAud)
	if cfg.SupabaseURL != "" {
		jwksURL := cfg.SupabaseURL + "/auth/v1/.well-known/jwks.json"
		verifier = verifier.WithJWKS(jwksURL, cfg.SupabaseURL+"/auth/v1")
		log.Info("supabase jwks", "url", jwksURL)
	}
	if cfg.AuthAllowHS256 {
		verifier = verifier.WithHS256(cfg.SupabaseJWTSecret)
		log.Warn("HS256 auth enabled: anyone with SUPABASE_JWT_SECRET can act as any user; never enable in production")
	}

	srv := &httpx.Server{
		Log:      log,
		Pool:     pool,
		Redis:    rdb,
		Auth:     verifier,
		Users:    users,
		Rides:    rides,
		Accounts: accounts,
		Live:     live,
		History:  hist,
		Push:     pusher,
		Clubs:    clubs,
		Bus:      events,
		Media:    store,

		Moderation: mod,

		Schedules: schedules,
		Billing:   pay,

		WebOrigins: cfg.WebOrigins,
	}

	httpServer := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           srv.Router(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Info("listening", "addr", cfg.HTTPAddr)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("http", "err", err)
			stop()
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		log.Error("shutdown", "err", err)
	}
}

// clubAnnouncer lets the scheduler announce a ride without the schedule
// package needing to know what a club post looks like.
type clubAnnouncer struct{ clubs *club.Service }

func (c clubAnnouncer) AnnounceRide(ctx context.Context, userID, clubID, channelID, rideID uuid.UUID) error {
	_, err := c.clubs.AnnounceRide(ctx, userID, clubID, channelID, rideID)
	return err
}

func newLogger(format, level string) *slog.Logger {
	var lvl slog.Level
	switch level {
	case "debug":
		lvl = slog.LevelDebug
	case "warn":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	opts := &slog.HandlerOptions{Level: lvl}
	if format == "json" {
		return slog.New(slog.NewJSONHandler(os.Stdout, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stdout, opts))
}

// checkConnectivity pings Postgres and Redis once and reports the outcome.
func checkConnectivity(ctx context.Context, log *slog.Logger, databaseURL, redisURL string) int {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		log.Error("database", "err", err)
		return 1
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		log.Error("database", "err", err)
		return 1
	}

	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		log.Error("redis url", "err", err)
		return 1
	}
	rdb := redis.NewClient(opt)
	defer func() { _ = rdb.Close() }()
	if err := rdb.Ping(ctx).Err(); err != nil {
		log.Error("redis", "err", err)
		return 1
	}

	log.Info("database and redis reachable")
	return 0
}
