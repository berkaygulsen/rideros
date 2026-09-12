package db

import "testing"

func TestToPgxScheme(t *testing.T) {
	cases := map[string]string{
		"postgres://u:p@host:5432/db":   "pgx5://u:p@host:5432/db",
		"postgresql://u:p@host:5432/db": "pgx5://u:p@host:5432/db",
		"pgx5://u:p@host:5432/db":       "pgx5://u:p@host:5432/db",
	}
	for in, want := range cases {
		if got := toPgxScheme(in); got != want {
			t.Errorf("toPgxScheme(%q) = %q, want %q", in, got, want)
		}
	}
}
