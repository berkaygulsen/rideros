.PHONY: run tidy sqlc test test-integration lint devtoken compose-up compose-down test-db

TEST_DATABASE_URL ?= postgres://rider:rider@localhost:5433/rider_test?sslmode=disable
TEST_LIVEKIT_URL ?= ws://localhost:7880
TEST_REDIS_URL ?= redis://localhost:6379/1

run:
	go run ./cmd/api

tidy:
	go mod tidy

sqlc:
	sqlc generate

# Unit tests only; integration tests skip without TEST_DATABASE_URL.
test:
	go test ./...

# Needs `make compose-up`. Creates the rider_test database on first run.
test-db:
	@docker compose exec -T postgres psql -U rider -d rider -tAc "SELECT 1 FROM pg_database WHERE datname='rider_test'" | grep -q 1 \
		|| docker compose exec -T postgres createdb -U rider rider_test

test-integration: test-db
	TEST_DATABASE_URL="$(TEST_DATABASE_URL)" TEST_LIVEKIT_URL="$(TEST_LIVEKIT_URL)" TEST_REDIS_URL="$(TEST_REDIS_URL)" go test -race -count=1 ./...

lint:
	golangci-lint run

devtoken:
	go run ./cmd/devtoken

compose-up:
	docker compose up -d

compose-down:
	docker compose down
