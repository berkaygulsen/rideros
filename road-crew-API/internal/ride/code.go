package ride

import (
	"crypto/rand"
	"encoding/hex"
	"math/big"
)

const codeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

func RandomCode() (string, error) {
	b := make([]byte, 6)
	max := big.NewInt(int64(len(codeAlphabet)))
	for i := range b {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		b[i] = codeAlphabet[n.Int64()]
	}
	return string(b), nil
}

func RandomInviteToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
