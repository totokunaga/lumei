package application

import (
	"context"

	"github.com/google/uuid"
)

// Principal is the signed-in user that a request's access token names.
type Principal struct {
	User      User
	SessionID uuid.UUID
}

type principalKey struct{}

// WithPrincipal returns a copy of ctx carrying the request's principal.
func WithPrincipal(ctx context.Context, principal Principal) context.Context {
	return context.WithValue(ctx, principalKey{}, principal)
}

// PrincipalFrom returns the principal of an authenticated request. Every
// use case acting on a user's data reads the user from here, never from the
// request, so a user can only reach their own data (BR-ACC-02).
func PrincipalFrom(ctx context.Context) (Principal, bool) {
	principal, ok := ctx.Value(principalKey{}).(Principal)
	return principal, ok
}
