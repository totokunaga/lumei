// Package config loads and exposes application configuration.
//
// Configuration is read from environment variables using github.com/caarlos0/env.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/caarlos0/env/v11"
)

// Config holds all configuration for the application.
// It is loaded once at startup and passed via dependency injection.
type Config struct {
	// Environment is "production" unless set otherwise. Production refuses
	// the settings meant only for local development; see Validate.
	Environment string `env:"APP_ENV" envDefault:"production"`

	Server ServerConfig
	RDB    RDBConfig
	Log    LogConfig
	Auth   AuthConfig
}

// expoGoBundleID is Expo Go's bundle ID. Apple issues tokens for it to
// anyone's Expo Go, so only local development may accept them.
const expoGoBundleID = "host.exp.Exponent"

// Validate rejects, in production, the settings meant only for local
// development: the dev sign-in, Expo Go's Apple client ID, and a database
// connection without TLS (BR-NFR-03).
func (c *Config) Validate() error {
	switch c.Environment {
	case "development":
		return nil
	case "production":
	default:
		return fmt.Errorf("APP_ENV must be production or development, not %q", c.Environment)
	}
	if c.Auth.DevSignIn {
		return errors.New("AUTH_DEV_SIGN_IN must be false in production")
	}
	if slices.Contains(c.Auth.AppleClientIDs, expoGoBundleID) {
		return errors.New("AUTH_APPLE_CLIENT_IDS must not list Expo Go (host.exp.Exponent) in production")
	}
	switch c.RDB.SSLMode {
	case "require", "verify-ca", "verify-full":
		return nil
	default:
		return fmt.Errorf("RDB_SSL_MODE must be require, verify-ca, or verify-full in production, not %q",
			c.RDB.SSLMode)
	}
}

// ServerConfig holds HTTP server configuration.
type ServerConfig struct {
	Port            string        `env:"SERVER_PORT" envDefault:"8080"`
	ReadTimeout     time.Duration `env:"SERVER_READ_TIMEOUT" envDefault:"10s"`
	WriteTimeout    time.Duration `env:"SERVER_WRITE_TIMEOUT" envDefault:"10s"`
	IdleTimeout     time.Duration `env:"SERVER_IDLE_TIMEOUT" envDefault:"60s"`
	ShutdownTimeout time.Duration `env:"SERVER_SHUTDOWN_TIMEOUT" envDefault:"15s"`

	// HealthCheckTimeout bounds every check of GET /health/full. The checks run
	// concurrently, so it is also the bound on the whole response.
	HealthCheckTimeout time.Duration `env:"HEALTH_CHECK_TIMEOUT" envDefault:"5s"`
}

// RDBConfig holds relational database configuration.
type RDBConfig struct {
	Host string `env:"RDB_HOST" envDefault:"localhost"`
	Port int    `env:"RDB_PORT" envDefault:"5432"`
	// User and Password have no envDefault, so no credential is embedded in the
	// binary and an unset variable is an error. See Validate.
	User     string `env:"RDB_USER"`
	Password string `env:"RDB_PASSWORD"`
	Name     string `env:"RDB_NAME" envDefault:"lumei"`
	SSLMode  string `env:"RDB_SSL_MODE" envDefault:"require"`
	// SSLRootCert is the path to a PEM CA bundle used to verify the server's
	// certificate under the verify-ca/verify-full SSL modes. RDS chains to a
	// private Amazon root, so a deployed task points this at the RDS bundle.
	// Empty for local/CI, where disable/require need no root of trust.
	SSLRootCert string `env:"RDB_SSL_ROOT_CERT"`

	MaxOpenConns     int           `env:"RDB_MAX_OPEN_CONNS" envDefault:"25"`
	MaxIdleConns     int           `env:"RDB_MAX_IDLE_CONNS" envDefault:"5"`
	ConnMaxLifetime  time.Duration `env:"RDB_CONN_MAX_LIFETIME" envDefault:"1h"`
	ConnMaxIdleTime  time.Duration `env:"RDB_CONN_MAX_IDLE_TIME" envDefault:"10m"`
	StatementTimeout time.Duration `env:"RDB_STATEMENT_TIMEOUT" envDefault:"10s"`

	// ConnectTimeout bounds the initial connect and ping at startup, so the
	// server fails to start quickly when the database is unreachable.
	ConnectTimeout time.Duration `env:"RDB_CONNECT_TIMEOUT" envDefault:"5s"`
}

// Validate rejects a database identity the environment did not supply.
func (c RDBConfig) Validate() error {
	if c.User == "" {
		return errors.New("RDB_USER must not be empty")
	}
	if c.Password == "" {
		return errors.New("RDB_PASSWORD must not be empty")
	}
	return nil
}

// DSN returns the PostgreSQL DSN string.
func (c RDBConfig) DSN() string {
	u := url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(c.User, c.Password),
		Host:   fmt.Sprintf("%s:%d", c.Host, c.Port),
		Path:   "/" + c.Name,
	}
	q := url.Values{}
	q.Set("sslmode", c.SSLMode)
	if c.StatementTimeout > 0 {
		q.Set("statement_timeout", postgresDuration(c.StatementTimeout))
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// postgresDuration renders a duration in milliseconds, a unit PostgreSQL
// accepts. time.Duration.String would produce values like "1m30s", which it
// rejects.
func postgresDuration(d time.Duration) string {
	milliseconds := d / time.Millisecond
	if d > 0 && d%time.Millisecond != 0 {
		milliseconds++
	}
	return strconv.FormatInt(int64(milliseconds), 10) + "ms"
}

// LogConfig holds logger configuration.
type LogConfig struct {
	Level       string `env:"LOG_LEVEL" envDefault:"info"`
	Format      string `env:"LOG_FORMAT" envDefault:"json"`
	AddSource   bool   `env:"LOG_ADD_SOURCE" envDefault:"false"`
	ServiceName string `env:"LOG_SERVICE_NAME" envDefault:"lumei-api"`
}

// AuthConfig holds sign-in and session configuration.
type AuthConfig struct {
	// SessionTTL is how long a session lasts after its last use. Each
	// refresh extends it by this much (BR-ACC-03). It is the lifetime of the
	// refresh token.
	SessionTTL time.Duration `env:"AUTH_SESSION_TTL" envDefault:"2160h"`

	// AccessTokenTTL is how long an access JWT is valid. It is also how long
	// a token issued before sign-out keeps working, since access tokens are
	// checked without the database.
	AccessTokenTTL time.Duration `env:"AUTH_ACCESS_TOKEN_TTL" envDefault:"15m"`

	// RefreshReuseGrace is how long a replaced refresh token still works, so
	// a refresh whose response was lost, or two racing refreshes, don't sign
	// the user out. Reusing it later ends the session, as a stolen token
	// would.
	RefreshReuseGrace time.Duration `env:"AUTH_REFRESH_REUSE_GRACE" envDefault:"1m"`

	// JWTSigningKey is the PEM-encoded (PKCS #8) P-256 private key that signs
	// access JWTs with ES256.
	JWTSigningKey string `env:"AUTH_JWT_SIGNING_KEY"`
	// JWTPreviousSigningKey is the key used before the last rotation. Tokens
	// it signed are still accepted until they expire. Empty when not
	// rotating.
	JWTPreviousSigningKey string `env:"AUTH_JWT_PREVIOUS_SIGNING_KEY"`

	// AppleClientIDs are the audiences a Sign in with Apple ID token may be
	// issued for: the iOS bundle ID, and later the Services ID used on
	// Android. Empty disables Apple sign-in.
	AppleClientIDs []string `env:"AUTH_APPLE_CLIENT_IDS" envSeparator:","`
	// AppleWebClientIDs are the Services IDs of Sign in with Apple's web flow,
	// which Android uses (BR-ACC-01). Their tokens are accepted too, but only
	// with the nonce the app made. The app gets them through a link that
	// another app could also receive. Empty disables Apple sign-in on Android.
	AppleWebClientIDs []string `env:"AUTH_APPLE_WEB_CLIENT_IDS" envSeparator:","`
	// AppleAppRedirectURL is the app link POST /auth/apple/callback sends
	// the web flow's result to, which returns it to the app.
	AppleAppRedirectURL string `env:"AUTH_APPLE_APP_REDIRECT_URL" envDefault:"lumei://apple-callback"`
	AppleIssuer         string `env:"AUTH_APPLE_ISSUER" envDefault:"https://appleid.apple.com"`
	AppleJWKSURL        string `env:"AUTH_APPLE_JWKS_URL" envDefault:"https://appleid.apple.com/auth/keys"`

	// GoogleClientIDs are the audiences a Google ID token may be issued for:
	// the web client ID the app passes to Google Sign-In. Empty disables
	// Google sign-in.
	GoogleClientIDs []string `env:"AUTH_GOOGLE_CLIENT_IDS" envSeparator:","`
	GoogleIssuer    string   `env:"AUTH_GOOGLE_ISSUER" envDefault:"https://accounts.google.com"`

	// GoogleJWKSURL serves the keys Google signs ID tokens with.
	GoogleJWKSURL string `env:"AUTH_GOOGLE_JWKS_URL" envDefault:"https://www.googleapis.com/oauth2/v3/certs"`

	// DevSignIn enables the "dev" provider, which signs in as any email
	// without proof. It is only for local development. Never enable it in a
	// deployed environment.
	DevSignIn bool `env:"AUTH_DEV_SIGN_IN" envDefault:"false"`

	// TokenEncryptionKey is the base64-encoded 256-bit AES key that encrypts
	// the Apple and Google refresh tokens stored to revoke sign-ins when an
	// account is deleted (BR-ACC-05).
	TokenEncryptionKey string `env:"AUTH_TOKEN_ENCRYPTION_KEY"`

	// AppleTeamID, AppleKeyID, and ApplePrivateKey sign the client secret
	// Apple's token and revoke endpoints need: the Apple Developer team, and
	// the ID and PEM-encoded (PKCS #8) contents of a Sign in with Apple .p8
	// key. Set all three, or none to skip storing and revoking Apple tokens.
	AppleTeamID     string `env:"AUTH_APPLE_TEAM_ID"`
	AppleKeyID      string `env:"AUTH_APPLE_KEY_ID"`
	ApplePrivateKey string `env:"AUTH_APPLE_PRIVATE_KEY"`
	AppleTokenURL   string `env:"AUTH_APPLE_TOKEN_URL" envDefault:"https://appleid.apple.com/auth/token"`
	AppleRevokeURL  string `env:"AUTH_APPLE_REVOKE_URL" envDefault:"https://appleid.apple.com/auth/revoke"`

	// GoogleClientSecret is the web OAuth client's secret, which exchanges
	// the app's server auth code for a refresh token. Empty skips storing
	// and revoking Google tokens.
	GoogleClientSecret string `env:"AUTH_GOOGLE_CLIENT_SECRET"`
	GoogleTokenURL     string `env:"AUTH_GOOGLE_TOKEN_URL" envDefault:"https://oauth2.googleapis.com/token"`
	GoogleRevokeURL    string `env:"AUTH_GOOGLE_REVOKE_URL" envDefault:"https://oauth2.googleapis.com/revoke"`
}

// AppleRevocationEnabled reports whether the Apple client secret can be
// signed, so Apple tokens can be stored and revoked.
func (c AuthConfig) AppleRevocationEnabled() bool {
	return c.AppleTeamID != "" && c.AppleKeyID != "" && c.ApplePrivateKey != ""
}

// Validate rejects lifetimes that would end every session at once, a
// missing signing or encryption key, and an incomplete Apple key.
func (c AuthConfig) Validate() error {
	if c.SessionTTL <= 0 {
		return errors.New("AUTH_SESSION_TTL must be positive")
	}
	if c.AccessTokenTTL <= 0 {
		return errors.New("AUTH_ACCESS_TOKEN_TTL must be positive")
	}
	if c.RefreshReuseGrace < 0 {
		return errors.New("AUTH_REFRESH_REUSE_GRACE must not be negative")
	}
	if c.JWTSigningKey == "" {
		return errors.New("AUTH_JWT_SIGNING_KEY must not be empty")
	}
	if c.TokenEncryptionKey == "" {
		return errors.New("AUTH_TOKEN_ENCRYPTION_KEY must not be empty")
	}
	set := 0
	for _, v := range []string{c.AppleTeamID, c.AppleKeyID, c.ApplePrivateKey} {
		if v != "" {
			set++
		}
	}
	if set != 0 && set != 3 {
		return errors.New(
			"AUTH_APPLE_TEAM_ID, AUTH_APPLE_KEY_ID, and AUTH_APPLE_PRIVATE_KEY must be set together")
	}
	return nil
}

// Load reads the environment variables used by the API server and returns a
// validated Config.
func Load() (Config, error) {
	return load(env.Options{})
}

// load is Load reading from opts, so tests can pass their own environment
// instead of changing the process's.
func load(opts env.Options) (Config, error) {
	cfg, err := env.ParseAsWithOptions[Config](opts)
	if err != nil {
		return Config{}, fmt.Errorf("failed to parse config from env: %w", err)
	}
	if err := cfg.RDB.Validate(); err != nil {
		return Config{}, err
	}
	if err := cfg.Auth.Validate(); err != nil {
		return Config{}, err
	}
	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// MigrateConfig holds configuration for the database migration CLI. It reuses
// the server's RDB connection parameters.
type MigrateConfig struct {
	RDB RDBConfig

	// MigrationsPath is the directory holding the .up.sql/.down.sql files.
	MigrationsPath string `env:"MIGRATIONS_PATH" envDefault:"./migration"`
	// StatementTimeout bounds how long a single migration statement may run.
	StatementTimeout time.Duration `env:"MIGRATION_STATEMENT_TIMEOUT" envDefault:"60s"`
}

// LoadMigrate reads the environment variables used by the migration CLI and
// returns a validated MigrateConfig.
func LoadMigrate() (MigrateConfig, error) {
	return loadMigrate(env.Options{})
}

// loadMigrate is LoadMigrate reading from opts, so tests can pass their own
// environment instead of changing the process's.
func loadMigrate(opts env.Options) (MigrateConfig, error) {
	cfg, err := env.ParseAsWithOptions[MigrateConfig](opts)
	if err != nil {
		return MigrateConfig{}, fmt.Errorf("failed to parse migrate config from env: %w", err)
	}
	if err := cfg.RDB.Validate(); err != nil {
		return MigrateConfig{}, err
	}
	// Migrations can run longer than API queries, so the session-level timeout
	// follows the migration timeout instead of the API default.
	cfg.RDB.StatementTimeout = cfg.StatementTimeout
	return cfg, nil
}
