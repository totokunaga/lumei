package application

import "errors"

// The errors more than one use case returns, and those the repositories
// return for the use cases to branch on.
var (
	// ErrUnauthenticated is returned for a request without a valid session.
	ErrUnauthenticated = errors.New("not signed in")
	// ErrNotFound is returned by repositories when no row matches.
	ErrNotFound = errors.New("not found")
	// ErrConflict is returned by repositories when a write breaks a unique
	// constraint, e.g. a concurrent sign-in created the same user first.
	ErrConflict = errors.New("conflicting write")
	// ErrAccountGone is returned by repositories when a write refers to a user
	// that no longer exists. The account was deleted (BR-ACC-05), but an access
	// token issued before the deletion still works.
	ErrAccountGone = errors.New("the account no longer exists")
)
