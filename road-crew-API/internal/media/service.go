// Package media stores the photos people post in a club.
//
// Uploads go through this server rather than straight from the app, so the
// same membership check that guards a post guards its attachments. The bytes
// land in Supabase Storage, which already backs up and serves them; the VPS
// keeps no state it would have to back up itself.
package media

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
)

// MaxBytes is generous for a phone photo and small enough that one upload
// cannot occupy the single VPS for long.
const MaxBytes = 8 << 20

// Only formats a phone camera actually produces, and that both platforms
// render without a decoder of our own.
var allowed = map[string]string{
	"image/jpeg": ".jpg",
	"image/png":  ".png",
	"image/webp": ".webp",
	"image/heic": ".heic",
}

type Service struct {
	baseURL    string
	bucket     string
	serviceKey string
	client     *http.Client
}

// New returns nil when storage is not configured. Callers treat that as
// "photos are off" rather than failing to boot: a club still works without them.
func New(supabaseURL, bucket, serviceKey string) *Service {
	if supabaseURL == "" || serviceKey == "" {
		return nil
	}
	if bucket == "" {
		bucket = "club-media"
	}
	return &Service{
		baseURL:    strings.TrimRight(supabaseURL, "/"),
		bucket:     bucket,
		serviceKey: serviceKey,
		client:     &http.Client{Timeout: 30 * time.Second},
	}
}

type Upload struct {
	URL  string `json:"url"`
	Mime string `json:"mime"`
}

// Put stores one image and returns its public URL. The name is a fresh UUID:
// the bucket is public, so the only thing keeping one club's photos out of
// another's reach is that the paths cannot be guessed or enumerated.
//
// ponytail: public bucket + unguessable path. If clubs ever hold anything
// worth hiding, switch to signed read URLs behind the membership check.
func (s *Service) Put(ctx context.Context, prefix, contentType string, body io.Reader, size int64) (Upload, error) {
	if s == nil {
		return Upload{}, domain.E(domain.ErrConflict, domain.ReasonMediaUnavailable, "photo uploads are not configured")
	}
	contentType = strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	ext, ok := allowed[contentType]
	if !ok {
		return Upload{}, domain.E(domain.ErrInvalid, domain.ReasonAttachmentType, "unsupported image type")
	}
	if size > MaxBytes {
		return Upload{}, domain.E(domain.ErrInvalid, domain.ReasonAttachmentTooLarge, "image is too large")
	}

	path := strings.Trim(prefix, "/") + "/" + uuid.NewString() + ext
	endpoint := fmt.Sprintf("%s/storage/v1/object/%s/%s", s.baseURL, s.bucket, path)

	// Cap the reader as well as trusting Content-Length: a client can lie
	// about the length, but it cannot make this read more than MaxBytes.
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, io.LimitReader(body, MaxBytes+1))
	if err != nil {
		return Upload{}, err
	}
	req.Header.Set("Authorization", "Bearer "+s.serviceKey)
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Cache-Control", "public, max-age=31536000, immutable")

	resp, err := s.client.Do(req)
	if err != nil {
		return Upload{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		detail, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return Upload{}, fmt.Errorf("storage upload: %d %s", resp.StatusCode, strings.TrimSpace(string(detail)))
	}

	return Upload{
		URL:  fmt.Sprintf("%s/storage/v1/object/public/%s/%s", s.baseURL, s.bucket, path),
		Mime: contentType,
	}, nil
}
