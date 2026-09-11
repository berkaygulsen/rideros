package user

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
)

func ptr[T any](v T) *T { return &v }

func TestUsernameTaken(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(pool)
	ctx := context.Background()
	name := "u_" + uuid.NewString()[:8]

	if _, err := svc.Upsert(ctx, uuid.New(), UpsertInput{Username: ptr(name)}); err != nil {
		t.Fatal(err)
	}
	_, err := svc.Upsert(ctx, uuid.New(), UpsertInput{Username: ptr(name)})
	if !errors.Is(err, domain.ErrConflict) || domain.ReasonOf(err) != domain.ReasonUsernameTaken {
		t.Fatalf("create: want username_taken, got %v", err)
	}

	other := uuid.New()
	if _, err := svc.Upsert(ctx, other, UpsertInput{}); err != nil {
		t.Fatal(err)
	}
	_, err = svc.Update(ctx, other, UpsertInput{Username: ptr(name)})
	if domain.ReasonOf(err) != domain.ReasonUsernameTaken {
		t.Fatalf("update: want username_taken, got %v", err)
	}
}

func TestConcurrentFirstUpsert(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(pool)
	id := uuid.New()

	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := svc.Upsert(context.Background(), id, UpsertInput{DisplayName: ptr("Rider")})
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent first upsert: %v", err)
		}
	}
}

func TestAvatarClearedByNull(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(pool)
	ctx := context.Background()
	id := uuid.New()

	u, err := svc.Upsert(ctx, id, UpsertInput{AvatarURL: domain.Optional[string]{Set: true, Value: ptr("https://a")}})
	if err != nil || u.AvatarUrl == nil {
		t.Fatalf("create: %v %v", err, u.AvatarUrl)
	}
	u, err = svc.Update(ctx, id, UpsertInput{DisplayName: ptr("x")})
	if err != nil || u.AvatarUrl == nil {
		t.Fatalf("absent avatar must be kept: %v %v", err, u.AvatarUrl)
	}
	u, err = svc.Update(ctx, id, UpsertInput{AvatarURL: domain.Optional[string]{Set: true}})
	if err != nil || u.AvatarUrl != nil {
		t.Fatalf("null avatar must clear: %v %v", err, u.AvatarUrl)
	}
}
