.PHONY: run tidy sqlc test lint devtoken compose-up compose-down

run:
	go run ./cmd/api

tidy:
	go mod tidy

sqlc:
	sqlc generate

test:
	go test ./...

devtoken:
	go run ./cmd/devtoken

compose-up:
	docker compose up -d

compose-down:
	docker compose down
