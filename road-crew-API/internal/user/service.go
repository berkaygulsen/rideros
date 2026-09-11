package user

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

var usernameRE = regexp.MustCompile(`^[a-zA-Z0-9_]{3,30}$`)

type Service struct {
	pool *pgxpool.Pool
	q    *sqlcdb.Queries
}

func New(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool, q: sqlcdb.New(pool)}
}

type UpsertInput struct {
	Username    *string
	DisplayName *string
	AvatarURL   *string
	Locale      *string
	UnitSystem  *string
}

func (s *Service) Get(ctx context.Context, id uuid.UUID) (sqlcdb.User, error) {
	u, err := s.q.GetUser(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.User{}, fmt.Errorf("%w: user", domain.ErrNotFound)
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
		AvatarUrl:   in.AvatarURL,
		Locale:      locale,
		UnitSystem:  units,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return sqlcdb.User{}, fmt.Errorf("%w: username taken", domain.ErrConflict)
		}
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
		taken, err := s.q.UsernameTaken(ctx, sqlcdb.UsernameTakenParams{Username: u, ID: id})
		if err != nil {
			return sqlcdb.User{}, err
		}
		if taken {
			return sqlcdb.User{}, fmt.Errorf("%w: username taken", domain.ErrConflict)
		}
		params.Username = &u
	}
	if in.DisplayName != nil {
		d := strings.TrimSpace(*in.DisplayName)
		params.DisplayName = &d
	}
	if in.AvatarURL != nil {
		params.AvatarUrl = in.AvatarURL
	}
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

	return s.q.UpdateUser(ctx, params)
}

func defaultUsername(id uuid.UUID) string {
	hex := strings.ReplaceAll(id.String(), "-", "")
	return "rider_" + hex[:8]
}

func validateUsername(v string) error {
	if !usernameRE.MatchString(v) {
		return fmt.Errorf("%w: username must be 3-30 letters, numbers, or underscore", domain.ErrInvalid)
	}
	return nil
}

func validateLocale(v string) error {
	if len(v) < 2 || len(v) > 16 {
		return fmt.Errorf("%w: locale", domain.ErrInvalid)
	}
	return nil
}

func validateUnits(v string) error {
	if v != "metric" && v != "imperial" {
		return fmt.Errorf("%w: unit_system must be metric or imperial", domain.ErrInvalid)
	}
	return nil
}

func isUniqueViolation(err error) bool {
	return err != nil && strings.Contains(err.Error(), "23505")
}
