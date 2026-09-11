package main

import (
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/joho/godotenv"
)

func main() {
	_ = godotenv.Load()

	sub := flag.String("sub", "", "user uuid (Supabase auth uid)")
	ttl := flag.Duration("ttl", time.Hour, "token lifetime")
	flag.Parse()

	secret := os.Getenv("SUPABASE_JWT_SECRET")
	if secret == "" {
		fmt.Fprintln(os.Stderr, "SUPABASE_JWT_SECRET is required")
		os.Exit(1)
	}
	aud := os.Getenv("SUPABASE_JWT_AUD")
	if aud == "" {
		aud = "authenticated"
	}
	if *sub == "" {
		fmt.Fprintln(os.Stderr, "usage: go run ./cmd/devtoken -sub <uuid>")
		os.Exit(1)
	}
	if _, err := uuid.Parse(*sub); err != nil {
		fmt.Fprintln(os.Stderr, "invalid uuid")
		os.Exit(1)
	}

	now := time.Now()
	claims := jwt.RegisteredClaims{
		Subject:   *sub,
		Audience:  jwt.ClaimStrings{aud},
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(now.Add(*ttl)),
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString([]byte(secret))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(signed)
}
