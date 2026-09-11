package user

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

var usernameRE = regexp.MustCompile(`^[a-zA-Z0-9_]{3,30}$`)

// Postgres default constraint names from migrations/0001_init.up.sql.
const (
	constraintUsersPkey     = "users_pkey"
	constraintUsersUsername = "users_username_key"
)

var (
	errNotFound      = domain.E(domain.ErrNotFound, domain.ReasonUserNotFound, "user")
	errUsernameTaken = domain.E(domain.ErrConflict, domain.ReasonUsernameTaken, "username taken")
)

type Service struct {
	pool *pgxpool.Pool
	q    *sqlcdb.Queries
}

func New(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool, q: sqlcdb.New(pool)}
}

// UpsertInput fields are nil/unset when absent from the request.
// AvatarURL is Optional so an explicit null clears it.
type UpsertInput struct {
	Username    *string
	DisplayName *string
	AvatarURL   domain.Optional[string]
	Locale      *string
	UnitSystem  *string
}

func (s *Service) Get(ctx context.Context, id uuid.UUID) (sqlcdb.User, error) {
	u, err := s.q.GetUser(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.User{}, errNotFound
	}
	return u, err
}

func (s *Service) Upsert(ctx context.Context, id uuid.UUID, in UpsertInput) (sqlcdb.User, error) {
	_, err := s.q.GetUser(ctx, id)
	if err == nil {
		return s.Update(ctx, id, in)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.User{}, err
	}

	username := defaultUsername(id)
	if in.Username != nil {
		username = strings.TrimSpace(*in.Username)
	}
	if err := validateUsername(username); err != nil {
		return sqlcdb.User{}, err
	}

	display := ""
	if in.DisplayName != nil {
		display = strings.TrimSpace(*in.DisplayName)
	}
	locale := "en"
	if in.Locale != nil {
		locale = strings.TrimSpace(*in.Locale)
	}
	units := "metric"
	if in.UnitSystem != nil {
		units = strings.TrimSpace(*in.UnitSystem)
	}
	if err := validateLocale(locale); err != nil {
		return sqlcdb.User{}, err
	}
	if err := validateUnits(units); err != nil {
		return sqlcdb.User{}, err
	}

	u, err := s.q.CreateUser(ctx, sqlcdb.CreateUserParams{
		ID:          id,
		Username:    username,
		DisplayName: display,
		AvatarUrl:   in.AvatarURL.Value,
		Locale:      locale,
		UnitSystem:  units,
	})
	switch {
	case db.IsUniqueViolation(err, constraintUsersPkey):
		// A concurrent first call created the profile; apply ours as an update.
		return s.Update(ctx, id, in)
	case db.IsUniqueViolation(err, constraintUsersUsername):
		return sqlcdb.User{}, errUsernameTaken
	case err != nil:
		return sqlcdb.User{}, err
	}
	return u, nil
}

func (s *Service) Update(ctx context.Context, id uuid.UUID, in UpsertInput) (sqlcdb.User, error) {
	if _, err := s.Get(ctx, id); err != nil {
		return sqlcdb.User{}, err
	}

	params := sqlcdb.UpdateUserParams{ID: id}

	if in.Username != nil {
		u := strings.TrimSpace(*in.Username)
		if err := validateUsername(u); err != nil {
			return sqlcdb.User{}, err
		}
		params.Username = &u
	}
	if in.DisplayName != nil {
		d := strings.TrimSpace(*in.DisplayName)
		params.DisplayName = &d
	}
	params.SetAvatarUrl = in.AvatarURL.Set
	params.AvatarUrl = in.AvatarURL.Value
	if in.Locale != nil {
		l := strings.TrimSpace(*in.Locale)
		if err := validateLocale(l); err != nil {
			return sqlcdb.User{}, err
		}
		params.Locale = &l
	}
	if in.UnitSystem != nil {
		u := strings.TrimSpace(*in.UnitSystem)
		if err := validateUnits(u); err != nil {
			return sqlcdb.User{}, err
		}
		params.UnitSystem = &u
	}

	// The unique index is the source of truth; checking first would race.
	u, err := s.q.UpdateUser(ctx, params)
	if db.IsUniqueViolation(err, constraintUsersUsername) {
		return sqlcdb.User{}, errUsernameTaken
	}
	return u, err
}

func defaultUsername(id uuid.UUID) string {
	hex := strings.ReplaceAll(id.String(), "-", "")
	return "rider_" + hex[:8]
}

func validateUsername(v string) error {
	if !usernameRE.MatchString(v) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "username must be 3-30 letters, numbers, or underscore")
	}
	return nil
}

func validateLocale(v string) error {
	if len(v) < 2 || len(v) > 16 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "locale")
	}
	return nil
}

func validateUnits(v string) error {
	if v != "metric" && v != "imperial" {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "unit_system must be metric or imperial")
	}
	return nil
}
